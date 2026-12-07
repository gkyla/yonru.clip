import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.overrideBundlerConfig(currentConfiguration => {
  if (currentConfiguration.mode === 'production') {
    return {
      ...currentConfiguration,
      devtool: false
    };
  }
  return currentConfiguration;
});
