# Fetches Instagram messages into Chatwoot, every minute.
#
# Chatwoot waits for Meta to send it each new message. Meta did not send ours,
# though the same login may read the chats, so this asks for them instead. It
# also brings in the last 20 messages of every older chat (Meta gives no more).
# If Meta does start sending, nothing is doubled: a message is known by its id.
#
# Nothing here ever sends anything to a customer.
#
# Put into the container by docker-compose.yml and started by
# instagram_fetch_schedule.rb. After a Chatwoot update, check that
# Messages::Instagram::MessageBuilder and Instagram::MessageText still look alike.
class InstagramFetchJob < ApplicationJob
  queue_as :scheduled_jobs

  class Refused < StandardError
    attr_reader :code

    def initialize(code, text)
      @code = code.to_i
      super("Meta refused, code #{code}: #{text}")
    end
  end

  BUDGET = 45.seconds       # one run ends before the next begins
  LIVE = 10.minutes         # a new chat's messages older than this arrive silently
  ANSWERABLE = 7.days       # an older chat waiting for our answer this long stays open
  PAGE = 10                 # chats in one call
  TRIES = 5                 # then a chat that keeps failing waits for its next message
  STOP_CODES = [4, 17, 32, 613, 80_002, 80_006].freeze # "too many calls"

  # Best first; the next is used when Meta doesn't know one of the fields
  FIELDS = [
    'id,created_time,from,to,message,is_unsupported,reply_to,story,attachments,shares{id,name,type,url,link}',
    'id,created_time,from,to,message,story,attachments',
    'id,created_time,from,to,message'
  ].freeze

  def self.key(channel, name) = "BRICKSANDJOY::IG_FETCH::#{channel.id}::#{name}"

  def perform
    Channel::Instagram.find_each do |channel|
      next if channel.inbox.blank? || channel.reauthorization_required?

      lock = self.class.key(channel, 'lock')
      next unless Redis::Alfred.set(lock, '1', nx: true, ex: 5.minutes.to_i)

      begin
        fetch(channel)
      ensure
        Redis::Alfred.delete(lock)
      end
    end
  end

  private

  def fetch(channel)
    @channel = channel
    @inbox = channel.inbox
    @our_name = nil
    return if Redis::Alfred.get(key('pause')).present?

    @until = Time.current + BUDGET
    @level = Redis::Alfred.get(key('fields')).to_i
    # One thread for each customer, so the old messages stay above the new ones
    @inbox.update!(lock_to_single_conversation: true) if Redis::Alfred.set(key('started'), '1', nx: true)
    set_times_right if Redis::Alfred.set(key('times_right'), '1', nx: true)
    newest
    older if Redis::Alfred.get(key('all_seen')).blank? && Redis::Alfred.get(key('pause')).blank?
    note('last_ok', Time.current.iso8601)
  rescue Refused => e
    note('last_error', "#{Time.current.iso8601} code #{e.code}")
    pause(10.minutes) if STOP_CODES.include?(e.code)
    @channel.authorization_error! if e.code == 190
  rescue StandardError => e
    note('last_error', "#{Time.current.iso8601} #{e.class}")
    Rails.logger.error("[InstagramFetch] #{e.class}: #{e.message}")
  end

  # Meta allows this app about 200 calls an hour, so one call brings a page of
  # chats together with their messages.
  def newest
    after = nil
    loop do
      page = chats(after)
      changed = take_all(page)
      after = next_page(page)
      break if after.nil? || changed < PAGE || Time.current > @until
    end
  end

  # The older chats, one page a minute, until every one was seen once
  def older
    page = chats(Redis::Alfred.get(key('older_after')).presence)
    take_all(page)
    after = next_page(page)
    after ? note('older_after', after) : note('all_seen', '1')
  end

  def chats(after)
    ask("#{@channel.instagram_id}/conversations", platform: 'instagram', limit: PAGE, after: after,
                                                  fields: "id,updated_time,messages.limit(20){#{FIELDS[@level]}}")
  rescue Refused => e
    raise unless e.code == 100 && @level < FIELDS.size - 1

    @level += 1
    note('fields', @level)
    retry
  end

  def next_page(page)
    page.dig('paging', 'cursors', 'after') if page.dig('paging', 'next').present?
  end

  def take_all(page)
    changed = Array(page['data']).reject { |c| done?(c) }
    changed.each { |chat| take(chat) }
    changed.size
  end

  # The first import let Chatwoot assign old chats, which made them look active
  # at the time of the import
  def set_times_right
    @inbox.conversations.find_each do |c|
      at = c.messages.chat.reorder(created_at: :desc).pick(:created_at)
      c.update_columns(last_activity_at: at) if at
    end
  end

  def done?(chat)
    Redis::Alfred.hget(key('seen'), chat['id']) == chat['updated_time'] ||
      Redis::Alfred.hget(key('failed'), chat['id']) == "#{chat['updated_time']}|#{TRIES}"
  end

  def take(chat)
    Redis::Alfred.hset(key('seen'), chat['id'], chat['updated_time']) if import(chat)
  rescue StandardError => e
    raise if e.is_a?(Refused) && (e.code == 190 || STOP_CODES.include?(e.code))

    time, tries = Redis::Alfred.hget(key('failed'), chat['id']).to_s.split('|')
    tries = time == chat['updated_time'] ? tries.to_i + 1 : 1
    Redis::Alfred.hset(key('failed'), chat['id'], "#{chat['updated_time']}|#{tries}")
    note('last_error', "#{Time.current.iso8601} one chat: #{e.is_a?(Refused) ? "code #{e.code}" : e.class}")
    Rails.logger.error("[InstagramFetch] one chat: #{e.class}: #{e.message}")
  end

  # true when the whole chat is in; false to look again in a minute
  def import(chat)
    messages = Array(chat.dig('messages', 'data')).select { |m| m['from'].is_a?(Hash) && m['created_time'] }.sort_by { |m| Time.zone.parse(m['created_time']) }
    customer = messages.flat_map { |m| [m['from'], *Array(m.dig('to', 'data'))] }.compact.find { |p| p['id'] && !ours?(p) }
    return true if customer.nil?

    recent = Time.zone.parse(messages.last['created_time']) > LIVE.ago
    thread = contact_inbox_for(customer, with_profile: recent)
    first_time = thread.conversations.none?
    whole = true
    messages.each do |m|
      next if @channel.find_message_by_source_id(m['id'])

      out = ours?(m['from'])
      if out
        if being_sent?(thread, m)
          whole = false
          next
        end
        next if sent_from_here?(thread, m)
      end
      silent = first_time && Time.zone.parse(m['created_time']) < LIVE.ago
      Builder.new(event(m, customer, out), @inbox, m, silent: silent, outgoing_echo: out).perform
    end
    tidy(thread.conversations.last) if first_time
    whole
  end

  def ours?(person)
    return true if person['id'].to_s == @channel.instagram_id.to_s

    @our_name ||= Redis::Alfred.get(key('our_name')).presence ||
                  ask(@channel.instagram_id, fields: 'username')['username'].to_s.tap { |n| note('our_name', n) }
    @our_name.present? && person['username'].to_s == @our_name
  end

  def contact_inbox_for(customer, with_profile:)
    found = @inbox.contact_inboxes.find_by(source_id: customer['id'])
    return found if found

    profile = begin
      with_profile ? ask(customer['id'], fields: 'name,username,profile_pic') : {}
    rescue Refused => e
      raise if e.code == 190 || STOP_CODES.include?(e.code)

      {}
    end
    username = profile['username'].presence || customer['username']
    user = { 'id' => customer['id'], 'username' => username, 'profile_pic' => profile['profile_pic'],
             'name' => profile['name'].presence || username || 'Instagram user' }.with_indifferent_access
    service = Instagram::MessageText.new({}, @channel)
    service.send(:inbox_channel, nil)
    service.send(:find_or_create_contact, user)
    @inbox.contact_inboxes.find_by!(source_id: customer['id'])
  end

  # An answer written in Chatwoot gets Meta's id only after it was sent
  def being_sent?(thread, message)
    Time.zone.parse(message['created_time']) > 1.minute.ago && from_here(thread, message).exists?(source_id: nil)
  end

  # Text and a photo sent together are two messages at Meta, one in Chatwoot
  def sent_from_here?(thread, message)
    from_here(thread, message).any? do |m|
      message['message'].present? ? m.content.to_s.strip == message['message'].strip : m.attachments.any?
    end
  end

  def from_here(thread, message)
    at = Time.zone.parse(message['created_time'])
    Message.where(conversation_id: thread.conversations.select(:id), message_type: :outgoing, private: false,
                  sender_type: 'User', created_at: (at - 2.minutes)..(at + 2.minutes)).where.not(status: :failed)
  end

  # Meta's stored message in the shape of the one it would have sent
  def event(message, customer, out)
    us = { id: @channel.instagram_id }
    them = { id: customer['id'] }
    story = message['story'].is_a?(Hash) ? message['story'] : {}
    files = Array(message.dig('attachments', 'data')).filter_map { |a| file(a) }
    links = Array(message.dig('shares', 'data')).filter_map { |s| s['link'].presence || s['url'].presence }
    links << story.dig('mention', 'link') if story['mention'].is_a?(Hash)
    text = [message['message'].presence, *links.compact].compact.join("\n").presence
    reply = {}
    reply[:mid] = message.dig('reply_to', 'mid') if message['reply_to'].is_a?(Hash)
    reply[:story] = { id: story.dig('reply_to', 'id'), url: story.dig('reply_to', 'link') } if story['reply_to'].is_a?(Hash)

    { sender: out ? us : them, recipient: out ? them : us,
      message: { mid: message['id'], text: text, attachments: files.presence, reply_to: reply.compact.presence,
                 is_unsupported: (true if message['is_unsupported'] || (text.nil? && files.empty?)) }.compact }.with_indifferent_access
  end

  def file(attachment)
    type, url = %w[image video audio].filter_map { |t| (u = attachment.dig("#{t}_data", 'url')) && [t, u] }.first
    url ||= attachment['file_url']
    type ||= attachment['mime_type'].to_s[%r{\A(image|video|audio)/}, 1] || 'file'
    { type: type, payload: { url: url } } if url.present?
  end

  # A chat that was just brought in: open and unread if the customer still waits
  # for an answer, otherwise resolved and read
  def tidy(conversation)
    return if conversation.nil?

    last = conversation.messages.chat.reorder(created_at: :desc, id: :desc).first
    return if last.nil? || last.created_at > LIVE.ago

    waits = last.incoming? && last.created_at > ANSWERABLE.ago
    first_answer = conversation.messages.chat.outgoing.minimum(:created_at)
    conversation.update_columns({ first_reply_created_at: first_answer, waiting_since: (last.created_at if waits),
                                  status: waits ? :open : :resolved,
                                  agent_last_seen_at: (Time.current unless waits) })
  end

  def ask(path, **query)
    sleep 0.5 # Meta allows two such calls a second
    reply = HTTParty.get("#{@channel.base_uri}/#{path}", query: query.compact, timeout: 20,
                                                         headers: { 'Authorization' => "Bearer #{@channel.access_token}" })
    body = JSON.parse(reply.body)
    slow_down(reply.headers)
    raise Refused.new(body.dig('error', 'code'), body.dig('error', 'message')) if body['error']

    body
  end

  # Meta says with every answer how much of its allowance is used, in percent
  def slow_down(headers)
    app = JSON.parse(headers['x-app-usage'].presence || '{}')
    business = JSON.parse(headers['x-business-use-case-usage'].presence || '{}').values.flatten
    used = [app, *business].flat_map { |u| u.values_at('call_count', 'total_cputime', 'total_time') }.compact.map(&:to_i).max.to_i
    note('usage', used)
    pause(used >= 90 ? 10.minutes : 3.minutes) if used >= 70
  rescue JSON::ParserError, NoMethodError
    nil
  end

  def pause(time) = Redis::Alfred.set(key('pause'), '1', ex: time.to_i)
  def key(name) = self.class.key(@channel, name)
  def note(name, value) = Redis::Alfred.set(key(name), value)

  # Chatwoot's own builder, with the time the message was really written
  class Builder < Messages::Instagram::MessageBuilder
    def initialize(messaging, inbox, stored, silent:, outgoing_echo:)
      super(messaging, inbox, outgoing_echo: outgoing_echo)
      @time = Time.zone.parse(stored['created_time'])
      @silent = silent
    end

    private

    def build_message
      return if message_already_exists?

      silent = @silent
      @message = conversation.messages.create!(message_params.merge(created_at: @time)) do |m|
        m.define_singleton_method(:send_reply) { nil } # it is on Instagram already
        # No alerts, automatic greetings or reopening for old messages
        m.define_singleton_method(:execute_after_create_commit_callbacks) { nil } if silent
      end
      save_story_id
      attachments.each { |a| process_attachment(a) }
    end

    def build_conversation
      silent = @silent
      owner = contact.contact_inboxes.find_by!(source_id: message_source_id)
      Conversation.create!(conversation_params.merge(contact_inbox_id: owner.id, created_at: @time, last_activity_at: @time)) do |c|
        if silent
          c.define_singleton_method(:notify_conversation_creation) { nil }
          c.define_singleton_method(:run_auto_assignment) { nil }
        end
      end
    end

    # A file that can't be downloaded any more must not lose the message
    def attach_file(attachment, url)
      super
    rescue StandardError => e
      Rails.logger.warn("[InstagramFetch] a file was not downloaded: #{e.class}")
    end

    # Let the job see it and try again
    def handle_error(error) = raise(error)
  end
end
