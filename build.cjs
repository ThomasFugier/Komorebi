const path = require('node:path');
const webpack = require('webpack');

const root = __dirname;
const compiler = webpack({
  context: root,
  mode: 'production',
  entry: './src/main.js',
  output: {
    path: path.join(root, 'dist'),
    filename: 'komorebi.js',
  },
  performance: { hints: false },
});

compiler.run((error, result) => {
  if (error || result.hasErrors()) {
    console.error(error ?? result.toString({ all: false, errors: true }));
    process.exitCode = 1;
  } else {
    console.log(result.toString({ all: false, assets: true, timings: true }));
  }
  compiler.close(closeError => {
    if (closeError) {
      console.error(closeError);
      process.exitCode = 1;
    }
  });
});
