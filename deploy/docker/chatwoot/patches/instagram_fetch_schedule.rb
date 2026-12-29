# Runs instagram_fetch_job.rb every minute, in the worker only.
Rails.application.config.to_prepare do
  if Sidekiq.server?
    Sidekiq::Cron::Job.create(name: 'bricksandjoy_instagram_fetch', cron: '* * * * *', class: 'InstagramFetchJob',
                              queue: 'scheduled_jobs', active_job: true)
  end
end
