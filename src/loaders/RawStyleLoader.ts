import { type PitchLoaderDefinitionFunction } from 'webpack'

// Proxies css-loader's module (the same way style-loader does), adding the css text as the `css` export.
// Pitch only (no `default` normal loader): returning from the pitch skips this loader's normal phase.
export const pitch: PitchLoaderDefinitionFunction = function (remainingRequest) {
  const request = JSON.stringify(this.utils.contextify(this.context, `!!${remainingRequest}`))
  return [`import content from ${request}`, `export * from ${request}`, 'export const css = content.toString()'].join('\n')
}
