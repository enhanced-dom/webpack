import IgnoreEmitWebpackPlugin from 'ignore-emit-webpack-plugin'
import MiniCssExtractPlugin from 'mini-css-extract-plugin'

import { type RawCssExport, styleConfigFactory, StyleStrategy } from '../loaders'
import { unrelatedAssetsRegex } from './typedStyles.helpers'

export const typedStylesConfigFactory = ({
  raw,
  layer,
  rawCssExport,
  filePaths,
  outputPath,
}: {
  raw?: boolean
  layer?: boolean
  rawCssExport?: RawCssExport
  filePaths: string[]
  outputPath?: string
}) => {
  // with an output: library builds; without: only the typings next to the sources
  const strategy = outputPath ? StyleStrategy.EMIT : StyleStrategy.INJECT
  return {
    mode: 'development',
    entry: { bundle: filePaths },
    devtool: false,
    output: outputPath ? { path: outputPath } : undefined,
    module: {
      rules: [
        {
          test: /\.(pcss|css)$/,
          use: styleConfigFactory({ raw, layer, rawCssExport, typedStyles: true, parser: 'postcss', strategy }),
        },
        {
          test: /\.(scss|sass)$/,
          use: styleConfigFactory({ raw, layer, rawCssExport, typedStyles: true, parser: 'postcss-scss', strategy }),
        },
      ],
    },
    // Some styleConfigFactory variants wire in `MiniCssExtractPlugin.loader`, which errors without the plugin.
    // Registering it unconditionally is harmless: the bundle css it would produce is ignored above anyway.
    plugins: [new IgnoreEmitWebpackPlugin(unrelatedAssetsRegex(filePaths)), new MiniCssExtractPlugin()],
  }
}
