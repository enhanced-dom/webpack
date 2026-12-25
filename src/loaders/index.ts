import MiniCssExtractPlugin from 'mini-css-extract-plugin'
import enhancedResolve from 'enhanced-resolve'
import codeImport from 'remark-code-import'
import imageUnwrap from 'rehype-unwrap-images'
import imageImport from 'remark-embed-images'

// Resolving the loaders' absolute paths needs `require.resolve` (extensionless, so it finds the `.ts`
// source under ts-jest and the compiled `.js` in the built output alike) - delegated to a plain `.cjs`
// sibling since this file's own build output has no `require` at all (see that file for why).
import loaderPaths from './loaderPaths.cjs'
import { RawCssExport, wrapInLayerPlugin } from './layer.helpers'

export { RawCssExport }

// `enhanced-resolve`'s named exports aren't statically analyzable by Node's CJS/ESM interop
// (cjs-module-lexer) at runtime, so `import { create } from 'enhanced-resolve'` throws
// `SyntaxError: Named export 'create' not found` for real ESM consumers - destructuring off the
// default import is the Node-recommended workaround.
const { create: createEnhancedResolver } = enhancedResolve

export enum StyleStrategy {
  // app builds: the css reaches the dom through a `<style>` tag (style-loader); `raw`: the css stays inside the js
  INJECT = 'inject',
  // app builds: the css goes to a css bundle (mini-css-extract-plugin)
  EXTRACT = 'extract',
  // library builds (`raw` / `layer`): a js module (+ typings, + layered css) is written per stylesheet instead of bundling
  EMIT = 'emit',
}

export const styleConfigFactory = ({
  raw = false,
  layer = false,
  strategy = StyleStrategy.INJECT,
  // `layer` only: whether the raw css is bundled (`css`), or `getCss()` reads it from the document where needed
  rawCssExport = RawCssExport.ALWAYS,
  sourceMap = false,
  typedStyles = false,
  modules = undefined as
    | { localIdentName?: string; mappings?: { filter: string; transform: (p: string) => string }[] }
    | (boolean & { localIdentName?: never; mappings?: never })
    | undefined,
  parser = undefined as 'postcss' | 'postcss-scss' | undefined,
  aliases = {} as Record<string, string>,
} = {}) => {
  if (raw && layer) {
    throw new Error('`raw` and `layer` are mutually exclusive')
  }
  const loaders = []

  // Order matters: the emit / typings loaders evaluate the rest of the chain at build time, so the dom loaders
  // (style-loader, mini-css-extract-plugin) must come before them, and the raw loader (adding `css`) after them.
  // Library builds (emitting) write their own typings, next to the emitted js.
  if (raw) {
    if (strategy === StyleStrategy.INJECT) {
      if (typedStyles) {
        loaders.push({ loader: loaderPaths.typedStylesLoader })
      }
    } else {
      // the css stays inside the js, so extracting it can only mean emitting the js
      loaders.push({ loader: loaderPaths.emitStylesLoader })
    }
    loaders.push({ loader: loaderPaths.rawStyleLoader })
  } else if (layer) {
    // the js module keeps the exports plus the adoptable `stylesheet`;
    // the wrapped css reaches the dom like any css (`@media not all` keeps it inert there)
    if (strategy === StyleStrategy.EMIT) {
      // the layered css goes next to the emitted js, for the consumer's own css pipeline
      loaders.push({ loader: loaderPaths.emitStylesLoader, options: { layer: true, rawCssExport } })
    } else if (strategy === StyleStrategy.EXTRACT) {
      loaders.push(
        { loader: loaderPaths.layerStylesheetLoader, options: { rawCssExport } },
        { loader: MiniCssExtractPlugin.loader, options: { publicPath: './' } },
      )
      if (typedStyles) {
        loaders.push({ loader: loaderPaths.typedStylesLoader, options: { layer: true, rawCssExport } })
      }
    } else {
      loaders.push({ loader: loaderPaths.layerStylesheetLoader, options: { rawCssExport } }, { loader: 'style-loader' })
      if (typedStyles) {
        loaders.push({ loader: loaderPaths.typedStylesLoader, options: { layer: true, rawCssExport } })
      }
    }
  } else {
    // standard pcss
    if (strategy === StyleStrategy.INJECT) {
      loaders.push({ loader: 'style-loader' })
    } else {
      // there's no per-stylesheet js worth emitting, so emitting means extracting
      loaders.push({ loader: MiniCssExtractPlugin.loader, options: { publicPath: './' } })
    }
    if (typedStyles) {
      loaders.push({ loader: loaderPaths.typedStylesLoader })
    }
  }

  const cssLoader = {
    loader: 'css-loader',
    options: {
      sourceMap,
      ...(modules || typedStyles
        ? {
            esModule: true,
            modules: {
              localIdentName: modules?.localIdentName ?? '[local]_[hash:base64:5]',
              getLocalIdent: (loaderContext: { resourcePath: string }, _: any, localName: string) => {
                const { resourcePath } = loaderContext
                const mappings = modules?.mappings ?? []
                const mapping = mappings.find(({ filter }) => resourcePath.includes(filter))
                if (!mapping) {
                  return undefined // this will trigger the default css-loader getLocalIdent function
                }
                return mapping.transform(localName)
              },
              exportLocalsConvention: 'camelCaseOnly',
              namedExport: true,
            },
            sourceMap,
          }
        : // icss: the layer plugin exports `layerName` through `:export`
          { modules: layer ? { mode: 'icss' } : false }),
    },
  }

  loaders.push(cssLoader)

  const resolveUrlLoader = {
    loader: 'resolve-url-loader',
  }

  loaders.push(resolveUrlLoader)

  const resolveCssImport = createEnhancedResolver.sync({
    extensions: ['.css'],
    modules: ['node_modules'],
    alias: aliases,
  })

  const postcssLoader = {
    loader: 'postcss-loader',
    options: {
      sourceMap: true,
      postcssOptions: {
        parser,
        plugins: [
          'postcss-normalize-whitespace',
          'postcss-discard-comments',
          [
            'postcss-import',
            {
              resolve: (id: string, basedir: string) => resolveCssImport(basedir, id),
              modules: ['./node_modules', 'node_modules'],
            },
          ],
          'postcss-nested',
          // 'autoprefixer',
          [
            'postcss-preset-env',
            {
              stage: 3,
              // the polyfill would compile the `@layer` blocks away
              ...(layer ? { features: { 'cascade-layers': false } } : {}),
            },
          ],
          ...(layer ? [wrapInLayerPlugin] : []),
        ],
      },
    },
  }

  loaders.push(postcssLoader)

  return loaders
}

export const nullConfigFactory = ({ rules = [] as RegExp[] } = {}) => {
  return rules.map((rule) => ({
    test: rule,
    use: 'null-loader',
    enforce: 'post',
  }))
}

export const fontExtensions = ['ttf', 'eot', 'woff', 'woff2']
export const imageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'ico']
export const assetExtensions = (extensions = [...imageExtensions, ...fontExtensions] as string[]) =>
  new RegExp(`\\.(${extensions.join('|')})(\\?.*$|$)?$`)

export const babelConfigFactory = ({ babel = undefined as any }) => {
  const loaders = [{ loader: 'babel-loader', options: babel }]
  return loaders
}

export const markdownConfigFactory = ({
  babel,
  remark = [],
  rehype = [],
  useProvider = false,
}: { babel?: any; remark?: any[]; rehype?: any[]; useProvider?: boolean } = {}) => {
  const loaders = []

  if (babel) {
    loaders.push(...babelConfigFactory({ babel }))
    loaders.push({
      loader: '@mdx-js/loader',
      options: {
        remarkPlugins: [codeImport, imageImport, imageUnwrap, ...remark],
        rehypePlugins: rehype,
        providerImportSource: useProvider ? '@mdx-js/react' : undefined,
      },
    })
  } else {
    loaders.push(
      {
        loader: 'html-loader',
      },
      {
        loader: 'markdown-loader',
      },
    )
  }
  return loaders
}
