# Read by check.sh. Every line that is meant to be shown starts with @@.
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
  say "Instagram inbox: #{c.auth_type}, needs a new login=#{c.reauthorization_required?}, conversations=#{c.inbox&.conversations&.count}, messages=#{c.inbox&.messages&.count}"
  d, err = ask('debug_token', app, input_token: t)
  say "login: #{err || "valid=#{d.dig('data', 'is_valid')} type=#{d.dig('data', 'type')} [#{Array(d.dig('data', 'scopes')).join(' ')}]"}"
  s, err = ask("#{c.instagram_id}/subscribed_apps", t)
  say "subscribed to: #{err || Array(s['data']).map { |a| "this app=#{a['id'].to_s == app_id.to_s} [#{Array(a['subscribed_fields']).join(' ')}]" }.join('; ').presence || 'nothing'}"
  v, err = ask("#{c.instagram_id}/conversations", t, platform: 'instagram', fields: 'updated_time', limit: 10)
  say "chats Meta lets it read: #{err || "#{v['data'].size} on the first page, newest #{v['data'].map { |x| x['updated_time'] }.max || '-'}"}"
end
say 'no Instagram inbox yet' if Channel::Instagram.none?
