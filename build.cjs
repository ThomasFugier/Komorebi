const fs = require('node:fs');
const path = require('node:path');
const webpack = require('webpack');

const root = __dirname;
const site = process.argv.includes('--site');
const output = path.join(root, site ? 'dist/site' : 'dist');
const compiler = webpack({
  context: root,
  mode: 'production',
  entry: './src/main.js',
  output: {
    path: output,
    filename: 'komorebi.js',
  },
  performance: { hints: false },
});

if (site) {
  compiler.hooks.thisCompilation.tap('KomorebiSite', compilation => {
    compilation.hooks.processAssets.tap('KomorebiSite', () => {
      const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace('./src/style.css', './style.css')
        .replace('./dist/komorebi.js', './komorebi.js');
      compilation.emitAsset('index.html', new webpack.sources.RawSource(html));
      const css = fs.readFileSync(path.join(root, 'src/style.css'));
      compilation.emitAsset('style.css', new webpack.sources.RawSource(css));
    });
  });
}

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
