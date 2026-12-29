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
Channel::Instagram.find_each do |c|
  all = c.inbox.messages.reorder(nil)
  open = c.inbox.conversations.open.reorder(nil)
  say "chats: #{c.inbox.conversations.reorder(nil).group(:status).count}, unsupported messages=#{all.where("content_attributes::text LIKE '%is_unsupported%'").count}, newest message #{all.maximum(:created_at)&.iso8601}, longest wait among open chats #{((Time.current - (open.minimum(:last_activity_at) || Time.current)) / 86_400).round(1)} days"
end
say 'no Instagram inbox yet' if Channel::Instagram.none?
