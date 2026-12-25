import { type LoaderContext } from 'webpack'

import { RawCssExport } from './layer.helpers'

// Evaluates the rest of the loader chain at build time, to read the stylesheet module's exports.
// `content` is css-loader's default export (its `toString()` gives the css).
export const importStyleModule = async (context: LoaderContext<unknown>, remainingRequest: string) => {
  const { default: content, ...exports } = await context.importModule(
    `${context.resourcePath}.webpack[javascript/auto]!=!${remainingRequest}`,
  )
  const values = Object.fromEntries(
    // ICSS values keep the quotes they were written with
    Object.entries(exports).map(([name, value]) => [name, String(value).replace(/^["'](.+)["']$/, '$1')]),
  )
  return { content, values }
}

// `rawCssExport` (layer only): `css` is only there when it's bundled
export const typingsCode = (exportNames: string[], layer: boolean, rawCssExport = RawCssExport.ALWAYS) =>
  [
    ...exportNames.map((exportName) => `export const ${exportName}: string;`),
    ...(layer
      ? [
          'export const stylesheet: CSSStyleSheet | undefined;',
          ...(rawCssExport === RawCssExport.ALWAYS ? ['export const css: string;'] : []),
          'export const getCss: () => string;',
        ]
      : []),
  ].join('\n')
