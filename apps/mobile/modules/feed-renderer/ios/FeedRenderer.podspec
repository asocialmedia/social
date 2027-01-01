Pod::Spec.new do |s|
  s.name           = 'FeedRenderer'
  s.version        = '1.0.0'
  s.summary        = 'Native Home feed compositor'
  s.description    = 'Clips and moves measured cards together with the Home timeline'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4',
    :tvos => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
