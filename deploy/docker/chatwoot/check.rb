# Read by check.sh. Every line that is meant to be shown starts with @@.
$stdout.sync = true
def say(text) = puts("@@#{text}")
def ask(path, token, **query)
  r = HTTParty.get("https://graph.facebook.com/#{GlobalConfigService.load('INSTAGRAM_API_VERSION', 'v22.0')}/#{path}",
                   query: query, headers: { 'Authorization' => "Bearer #{token}" }, timeout: 20)
  body = JSON.parse(r.body)
  e = body['error']
  # Digits out: Meta's messages can carry account numbers
  return [nil, "refused, code #{e['code']}/#{e['error_subcode'] || '-'}: #{e['message'].to_s.gsub(/\d{5,}/, '#')[0, 160]}"] if e

  [body, nil]
rescue StandardError => e
  [nil, "failed: #{e.class}"]
end

app_id = GlobalConfigService.load('INSTAGRAM_UNIFIED_APP_ID', nil)
app = "#{app_id}|#{GlobalConfigService.load('INSTAGRAM_UNIFIED_APP_SECRET', nil)}"
subs, err = ask("#{app_id}/subscriptions", app)
rows = subs ? subs['data'] : []
say "webhook in the Meta app: #{err || (rows.empty? ? 'none' : rows.map { |s| "#{s['object']} active=#{s['active']} ours=#{s['callback_url'] == "#{ENV.fetch('FRONTEND_URL')}/webhooks/instagram"} [#{Array(s['fields']).map { |f| f['name'] }.join(' ')}]" }.join('; '))}"

Channel::Instagram.find_each do |c|
  t = c.access_token
  if defined?(InstagramFetchJob)
    got = ->(n) { Redis::Alfred.get(InstagramFetchJob.key(c, n)) }
    seen = Redis::Alfred.with { |r| [r.hlen(InstagramFetchJob.key(c, 'seen')), r.hlen(InstagramFetchJob.key(c, 'failed'))] }
    say "fetching: last good run #{got['last_ok'] || 'none'}, all chats seen=#{got['all_seen'] == '1'}, chats in=#{seen[0]}, had trouble=#{seen[1]}, field set=#{got['fields'].to_i}, allowance used=#{got['usage'] || '?'}%, resting=#{got['pause'].present?}, last error #{got['last_error'] || 'none'}"
    mine = c.inbox.messages.reorder(nil).outgoing.where(sender_type: 'User', private: false)
    say "answers written in Chatwoot: #{mine.group(:status).count}, refusals #{mine.failed.map { |m| m.external_error.to_s[/\A\d+/] || 'other' }.tally}"
  end
  say "Instagram inbox: #{c.auth_type}, needs a new login=#{c.reauthorization_required?}, conversations=#{c.inbox&.conversations&.count}, messages=#{c.inbox&.messages&.count}"
  d, err = ask('debug_token', app, input_token: t)
  say "login: #{err || "valid=#{d.dig('data', 'is_valid')} type=#{d.dig('data', 'type')} [#{Array(d.dig('data', 'scopes')).join(' ')}]"}"
  s, err = ask("#{c.instagram_id}/subscribed_apps", t)
  say "subscribed to: #{err || Array(s['data']).map { |a| "this app=#{a['id'].to_s == app_id.to_s} [#{Array(a['subscribed_fields']).join(' ')}]" }.join('; ').presence || 'nothing'}"
  v, err = ask("#{c.instagram_id}/conversations", t, platform: 'instagram', fields: 'updated_time', limit: 10)
  say "chats Meta lets it read: #{err || "#{v['data'].size} on the first page, newest #{v['data'].map { |x| x['updated_time'] }.max || '-'}"}"
end
say 'no Instagram inbox yet' if Channel::Instagram.none?

# What Meta says about the messages Chatwoot could not show: field names and
# kinds only, every value is left out.
def shape(v)
  case v
  when Hash then "{#{v.map { |k, x| "#{k.to_s.gsub(/\d{3,}/, '#')}:#{shape(x)}" }.join(' ')}}"
  when Array then "[#{v.map { |x| shape(x) }.uniq.join('|')}]x#{v.size}"
  when String then v.start_with?('http') ? "url(#{URI.parse(v).host.to_s[/[^.]+\.[^.]+\z/]})" : (v.empty? ? "''" : 'text')
  else v.class.name.downcase
  end
rescue StandardError
  'text'
end
begin
Channel::Instagram.find_each do |c|
  bad = c.inbox.messages.reorder(id: :desc).limit(2000).select { |m| m.content_attributes['is_unsupported'] }
  say "unsupported: #{bad.size} (#{bad.group_by(&:message_type).transform_values(&:size)}), with text #{bad.count { |m| m.content.present? }}"
  ['id,message,is_unsupported,story,attachments,shares{id,name,type,url,link}', 'id,message,shares,attachments{id,mime_type,name,file_url,image_data,video_data,generic_template}'].each do |f|
    b, err = ask("#{c.instagram_id}/conversations", c.access_token, platform: 'instagram', limit: 8, fields: "messages.limit(20){#{f}}")
    next say("  #{err}") if err

    all = b['data'].flat_map { |x| Array(x.dig('messages', 'data')) }
    all.reject { |m| m['message'].present? }.map { |m| shape(m.except('id', 'message')) }.tally.first(12).each { |t, n| say "  no text, #{n}x #{t[0, 500]}" }
    say "  #{all.count { |m| m['message'].present? && m.keys.size > 2 }} with text and more: #{all.select { |m| m['message'].present? }.map { |m| shape(m.except('id', 'message')) }.reject { |t| t == '{}' }.tally.first(6)}"[0, 900]
  end
  rows = c.inbox.conversations.map do |v|
    chat = v.messages.chat.reorder(:created_at)
    l = chat.last
    "#{v.display_id}:#{v.status} last=#{((Time.current - l.created_at) / 86_400).round(1)}d #{l.message_type} shown=#{((Time.current - v.last_activity_at) / 86_400).round(1)}d notes=#{v.messages.reorder(nil).activity.count} assigned=#{v.assignee_id.present?}" if l
  end
  rows.compact.each_slice(4) { |s| say "  #{s.join(' | ')}" }
end
rescue StandardError => e
  say "check stopped: #{e.class}, #{e.backtrace.first(3).map { |l| l.split('/').last }.join(' < ')}"
end
