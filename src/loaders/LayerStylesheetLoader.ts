import { type PitchLoaderDefinitionFunction } from 'webpack'

import { layerStylesheetCode } from './layer.helpers'

// Proxies the extracted css module (the same way style-loader does), adding the layer's adoptable stylesheet.
// It cannot be added further down the chain: mini-css-extract-plugin evaluates those modules at build time,
// while the stylesheet has to be looked up in the browser.
// Pitch only (no `default` normal loader): returning from the pitch skips this loader's normal phase.
// PitchLoaderDefinitionFunction's return type has no Promise<string>, hence the explicit `this` typing instead.
export async function pitch(this: ThisParameterType<PitchLoaderDefinitionFunction>, remainingRequest: string) {
  const request = JSON.stringify(this.utils.contextify(this.context, `!!${remainingRequest}`))
  return [`import { layerName } from ${request}`, `export * from ${request}`, ...layerStylesheetCode()].join('\n')
}
