Pod::Spec.new do |s|
  s.name = 'ScoreClipboard'
  s.version = '1.0.0'
  s.summary = 'Access changed text for HighScore score suggestions'
  s.author = 'HighScore'
  s.homepage = 'https://highscore.live'
  s.license = 'Proprietary'
  s.platform = :ios, '16.4'
  s.source = { git: 'https://github.com/joshlebed/workshop.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
end
