# Lets Chatwoot find our own Instagram account after Meta's Unified Login.
#
# Chatwoot asks Meta for the accounts "assigned" to the login. Meta leaves that
# list empty when the Meta app and the Instagram account belong to the same
# business, as ours do, though the login may still use the account. So when it is
# empty, ask Meta what this login was granted (debug_token) and offer those
# accounts, but only the ones that Meta then lets this same login read.
#
# Put into the container by docker-compose.yml. After a Chatwoot update, check
# that app/services/instagram/unified_login_service.rb still has `accounts`,
# `account_details` and `request`; once Chatwoot handles this itself, delete it.
module InstagramSharedAccounts
  SCOPES = %w[instagram_basic instagram_manage_messages].freeze

  def accounts
    found = super
    return found if found.any?

    scopes = granted_scopes
    ids = scopes.select { |s| SCOPES.include?(s['scope']) }.flat_map { |s| Array(s['target_ids']) }.map(&:to_s).uniq
    found = ids.first(20).filter_map { |id| readable_account(id) }
    return found if found.any?

    # Shown on the connect page. Permission names only, never the token.
    names = scopes.map { |s| "#{s['scope']} (#{s['target_ids'] ? Array(s['target_ids']).size : 'all'})" }.join(', ')
    raise Instagram::UnifiedLoginService::Error,
          "#{I18n.t('instagram.no_accounts')} [Meta granted: #{names.presence || 'nothing'}; accounts readable: 0 of #{ids.size}]"
  end

  private

  def granted_scopes
    app = self.class.credentials
    reader = self.class.new(access_token: "#{app[:client_id]}|#{app[:client_secret]}")
    reader.send(:request, :get, 'debug_token', { input_token: @access_token }).dig('data', 'granular_scopes') || []
  end

  def readable_account(id)
    details = account_details(id)
    details.slice('id', 'username') if details['username'].present?
  rescue Instagram::UnifiedLoginService::Error
    nil
  end
end

Rails.application.config.to_prepare do
  unless Instagram::UnifiedLoginService.ancestors.include?(InstagramSharedAccounts)
    Instagram::UnifiedLoginService.prepend(InstagramSharedAccounts)
  end
end
