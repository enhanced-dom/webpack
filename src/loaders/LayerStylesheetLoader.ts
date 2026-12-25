import { type PitchLoaderDefinitionFunction } from 'webpack'

import { RawCssExport, layerStylesheetCode } from './layer.helpers'
import { importStyleModule } from './styleLoaders.helpers'

interface ILayerStylesheetLoaderOptions {
  rawCssExport?: RawCssExport
}

// Proxies the extracted css module (the same way style-loader does), adding the layer's adoptable stylesheet.
// It cannot be added further down the chain: mini-css-extract-plugin evaluates those modules at build time,
// while the stylesheet has to be looked up in the browser.
// Pitch only (no `default` normal loader): returning from the pitch skips this loader's normal phase.
// PitchLoaderDefinitionFunction's return type has no Promise<string>, hence the explicit `this` typing instead.
export async function pitch(
  this: ThisParameterType<PitchLoaderDefinitionFunction<ILayerStylesheetLoaderOptions>>,
  remainingRequest: string,
) {
  const { rawCssExport = RawCssExport.ALWAYS } = this.getOptions()
  const request = JSON.stringify(this.utils.contextify(this.context, `!!${remainingRequest}`))
  // the raw css comes from the chain minus the dom loader (style-loader / mini-css-extract-plugin) right after this one
  const cssRequest = [...this.loaders.slice(this.loaderIndex + 2).map((loader) => loader.request), this.resource].join('!')
  const { content } = await importStyleModule(this, cssRequest)
  return [
    `import { layerName } from ${request}`,
    `export * from ${request}`,
    ...layerStylesheetCode(content.toString(), rawCssExport),
  ].join('\n')
}
