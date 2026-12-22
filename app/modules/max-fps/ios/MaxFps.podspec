Pod::Spec.new do |s|
  s.name           = 'MaxFps'
  s.version        = '1.0.0'
  s.summary        = 'Asks the phone for its highest refresh rate'
  s.description    = s.summary
  s.author         = 'Rubi Vault'
  s.homepage       = 'https://github.com/nexusrubi/Rubi-Vault'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
