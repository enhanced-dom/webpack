import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { parse, type AtRule as PostcssAtRule, type ChildNode, type Declaration, type Plugin } from 'postcss'

// Where the stylesheet can't be adopted (no `stylesheet`), `getCss()` gives the css for a <style> instead ('' otherwise).
export enum RawCssExport {
  // the css text is bundled and exported as `css` (e.g. for server-side / declarative shadow dom rendering);
  // `getCss()` returns it
  ALWAYS = 'always',
  // no css text in the js: `getCss()` reads it at run time from the layer the document loaded (through the cssom)
  FALLBACK = 'fallback',
}

const readPackageName = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')).name ?? ''
  } catch {
    return ''
  }
}

// The package name is part of the hash because every component library has a similar `src/...` layout,
// and prebuilt layers of several libraries end up in the same document.
// Paths are taken relative to cwd (like the loader's `pathPrefix`) so the name doesn't depend on the build machine.
export const getLayerName = (resourcePath: string) => {
  const relativePath = path.relative(process.cwd(), resourcePath).split(path.sep).join('/')
  const hash = createHash('sha256').update(`${readPackageName()}:${relativePath}`).digest('hex').slice(0, 8)
  return `${path.parse(resourcePath).name.replace(/[^\w-]/g, '-')}-${hash}`
}

// The inverse of `wrapInLayerPlugin`, as the layers repository does when adopting:
// inside a <style> of the adopting root, layered rules would lose to unlayered ones.
export const unwrapLayerCss = (wrappedCss: string) =>
  parse(wrappedCss)
    .nodes.flatMap((node) => (node.type === 'atrule' && node.name === 'media' && node.params === 'not all' ? (node.nodes ?? []) : []))
    .flatMap((node) => (node.type === 'atrule' && node.name === 'layer' ? (node.nodes ?? []) : []))
    .map((node) => node.toString())
    .join('\n')

// The layer's rules as the document loaded them (`@media not all` and the layer wrapper dropped, as when adopting),
// read when called: the css bundle may load after the module runs. `layersRepository` doesn't exist where this is
// needed, hence the cssom lookup of its own. Needs `layerName` and `stylesheet` bindings in scope.
const documentLayerCssCode = `() => {
  if (stylesheet || typeof document === 'undefined' || typeof CSSLayerBlockRule === 'undefined') {
    return ''
  }
  return Array.from(document.styleSheets)
    .flatMap((sheet) => {
      try {
        return Array.from(sheet.cssRules)
      } catch {
        // cross-origin stylesheets served without CORS are not readable
        return []
      }
    })
    .flatMap((rule) => (rule instanceof CSSMediaRule && rule.media.mediaText === 'not all' ? Array.from(rule.cssRules) : [rule]))
    .filter((rule) => rule instanceof CSSLayerBlockRule && rule.name === layerName)
    .flatMap((rule) => Array.from(rule.cssRules, (inner) => inner.cssText))
    .join('\\n')
}`

// Needs a `layerName` binding in scope. The consumer needs `@enhanced-dom/css` installed.
export const layerStylesheetCode = (wrappedCss: string, rawCssExport: RawCssExport) => [
  `import { layersRepository } from '@enhanced-dom/css'`,
  // not strict: the css bundle may load after the module runs, the stylesheet fills in once it does
  `export const stylesheet = layersRepository?.getStylesheet(layerName, false)`,
  ...(rawCssExport === RawCssExport.FALLBACK
    ? [`export const getCss = ${documentLayerCssCode}`]
    : [`export const css = ${JSON.stringify(unwrapLayerCss(wrappedCss))}`, `export const getCss = () => (stylesheet ? '' : css)`]),
]

const generateLayerName = (resourcePath: string | undefined) => {
  if (!resourcePath) {
    throw new Error('Cannot generate a css layer name: postcss was not given the stylesheet path')
  }
  return getLayerName(resourcePath)
}

// a block (not the `@layer a, b;` ordering statement) naming a single layer
const isSingleLayerBlock = (node: ChildNode | undefined): node is PostcssAtRule =>
  node?.type === 'atrule' && node.name === 'layer' && !!node.nodes && !node.params.includes(',')

// @font-face does not work inside adopted stylesheets, only at document level.
// ICSS `:export`/`:import` blocks are only read by css-loader at top level.
const staysAtTopLevel = (node: ChildNode) =>
  node.type === 'comment' ||
  (node.type === 'atrule' && node.name === 'font-face') ||
  (node.type === 'rule' && (node.selector === ':export' || node.selector.startsWith(':import')))

const findExportedLayerName = (nodes: ChildNode[]) =>
  nodes
    .flatMap((node) => (node.type === 'rule' && node.selector === ':export' ? node.nodes : []))
    // kebab-case too: css-loader camel-cases export names when modules use `exportLocalsConvention: 'camelCaseOnly'`
    .find((node): node is Declaration => node.type === 'decl' && ['layerName', 'layer-name'].includes(node.prop))

// The layer name comes from (first match): an ICSS `:export { layerName: <name> }`, a stylesheet whose whole content is
// one `@layer <name> { ... }` block, or is generated. Unless exported by the author, it reaches js through an added `:export`
// (needs css-loader modules, at least in `icss` mode).
// `@media not all` keeps the rules from styling the document the bundle is loaded in; they only apply once adopted.
// OnceExit + being the last plugin: anything producing css (e.g. postcss-nested) has run by then.
export const wrapInLayerPlugin: Plugin = {
  postcssPlugin: 'enhanced-dom-wrap-in-layer',
  // eslint-disable-next-line @typescript-eslint/naming-convention
  OnceExit(root, { AtRule, Rule }) {
    const exportedName = findExportedLayerName(root.nodes)?.value.trim()
    const content = root.nodes.filter((node) => !staysAtTopLevel(node))
    const [first] = content
    const layer =
      content.length === 1 && isSingleLayerBlock(first) && (!exportedName || first.params.trim() === exportedName)
        ? first
        : new AtRule({ name: 'layer', params: exportedName ?? generateLayerName(root.source?.input.file) }).append(content)
    root.append(new AtRule({ name: 'media', params: 'not all' }).append(layer))
    if (!exportedName) {
      root.append(new Rule({ selector: ':export' }).append({ prop: 'layerName', value: layer.params.trim() }))
    }
  },
}
