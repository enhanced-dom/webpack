import { type LoaderContext } from 'webpack'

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

export const typingsCode = (exportNames: string[], layer: boolean) =>
  [
    ...exportNames.map((exportName) => `export const ${exportName}: string;`),
    ...(layer ? ['export const stylesheet: CSSStyleSheet | undefined;', 'export const getCss: () => string;'] : []),
  ].join('\n')
