import { type Configuration } from 'webpack'
import MiniCssExtractPlugin from 'mini-css-extract-plugin'
import path from 'path'

import { getInMemoryCompiler } from '../src/compiler.helpers'
import { RawCssExport, styleConfigFactory, StyleStrategy } from '../src/loaders'
import { getLayerName } from '../src/loaders/layer.helpers'

// This package is built as real ESM (`package.json`'s `"type": "module"`), and webpack decides how
// to load a loader module (`require()` vs. dynamic `import()`) from that. Running this test against
// this package's own `src/loaders/*.ts` would go through ts-jest's CommonJS transform, which Node's
// own CJS/ESM interop then double-wraps on `import()` - an artifact of the test environment, not of
// real usage. Pointing it at the already-built `dist/` output instead exercises the loaders exactly as
// a real consumer would load them (requires `npm run build` to have run first - see `pretest`).
const sourceLoadersFolder = path.join(__dirname, '..', 'src', 'loaders')
const builtLoadersFolder = path.join(__dirname, '..', 'dist', 'loaders')
const toBuiltLoader = (loaderItem: ReturnType<typeof styleConfigFactory>[number]) =>
  typeof loaderItem === 'object' && loaderItem.loader.startsWith(sourceLoadersFolder)
    ? { ...loaderItem, loader: path.join(builtLoadersFolder, `${path.parse(loaderItem.loader).name}.js`) }
    : loaderItem

describe('style loaders', () => {
  test(
    'writes a typings file next to the source css, describing its named exports',
    (done) => {
      const testFolder = path.join(__dirname, 'style_typings_test')
      const cssPath = path.join(testFolder, 'style.css')
      const dtsPath = `${cssPath}.d.ts`
      const use = styleConfigFactory({ typedStyles: true }).map(toBuiltLoader)
      const config: Configuration = {
        mode: 'development',
        target: 'web',
        entry: path.join(testFolder, 'index.js'),
        output: {
          filename: 'bundle.js',
          publicPath: '',
          path: testFolder,
        },
        module: {
          rules: [
            {
              test: /\.css$/,
              use,
            },
          ],
        },
      }
      const testCompiler = getInMemoryCompiler(config)
      if (!testCompiler.inputFileSystem.existsSync(testFolder)) {
        testCompiler.inputFileSystem.mkdirpSync(testFolder)
      }
      testCompiler.inputFileSystem.writeFileSync(cssPath, '.foo { color: red; }')
      testCompiler.inputFileSystem.writeFileSync(path.join(testFolder, 'index.js'), "import './style.css'")

      testCompiler.outputFileSystem.mkdirpSync(testFolder)

      testCompiler.run((error, stats) => {
        if (error || stats?.hasErrors()) {
          done(error || stats?.toJson('errors-only').errors?.[0])
          return
        }
        try {
          expect(testCompiler.outputFileSystem.existsSync(dtsPath)).toEqual(true)
          expect(testCompiler.outputFileSystem.readFileSync(dtsPath, 'utf-8')).toContain('export const foo: string;')
          done()
        } catch (e) {
          done(e)
        }
      })
    },
    60 * 1000,
  )

  const compileStyles = (
    testFolder: string,
    options: Parameters<typeof styleConfigFactory>[0],
    cssContent: string,
    reexportedNames: string[],
  ) => {
    const cssPath = path.join(testFolder, 'style.css')
    const use = styleConfigFactory(options).map(toBuiltLoader)
    const cssLibraryStubPath = path.join(testFolder, 'enhanced-dom-css.stub.js')
    const config: Configuration = {
      mode: 'development',
      target: 'web',
      devtool: false,
      entry: path.join(testFolder, 'index.js'),
      output: { filename: 'bundle.js', publicPath: '', path: testFolder },
      module: { rules: [{ test: /\.css$/, use }] },
      resolve: { alias: { '@enhanced-dom/css': cssLibraryStubPath } },
      plugins: [new MiniCssExtractPlugin({ filename: 'bundle.css' })],
    }
    const testCompiler = getInMemoryCompiler(config)
    testCompiler.inputFileSystem.mkdirpSync(testFolder)
    testCompiler.inputFileSystem.writeFileSync(cssPath, cssContent)
    testCompiler.inputFileSystem.writeFileSync(
      path.join(testFolder, 'index.js'),
      `export { ${reexportedNames.join(', ')} } from './style.css'`,
    )
    testCompiler.inputFileSystem.writeFileSync(cssLibraryStubPath, 'export const layersRepository = undefined')
    testCompiler.outputFileSystem.mkdirpSync(testFolder)
    return new Promise<typeof testCompiler>((resolve, reject) =>
      testCompiler.run((error, stats) =>
        error || stats?.hasErrors() ? reject(error ?? stats?.toJson('errors-only').errors?.[0]) : resolve(testCompiler),
      ),
    )
  }

  const compileLayered = (
    testFolder: string,
    strategy: StyleStrategy,
    cssContent = "@font-face { font-family: x; src: url('data:,'); } .foo { color: red; }",
    typedStyles = false,
  ) =>
    compileStyles(
      testFolder,
      { layer: true, strategy, typedStyles },
      cssContent,
      // library builds (emit) only deliver the emitted per-stylesheet modules, the bundle has no `stylesheet`
      strategy === StyleStrategy.EMIT ? ['layerName'] : ['layerName', 'stylesheet'],
    )

  test(
    'LAYER-1: layered css goes to the css bundle inside its own @layer, with only the layer name exported to js',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_test')
      const layerName = getLayerName(path.join(testFolder, 'style.css'))
      const { outputFileSystem } = await compileLayered(testFolder, StyleStrategy.EXTRACT)
      const css = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.css'), 'utf-8')
      expect(css).toMatch(new RegExp(`@media not all\\s*{\\s*@layer ${layerName}\\s*{\\s*\\.foo`))
      expect(css.indexOf('@font-face')).toBeLessThan(css.indexOf('@layer'))
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.js'), 'utf-8')
      expect(js).toContain(`"${layerName}"`)
      expect(js).toMatch(/layersRepository\?\.getStylesheet\(\S+\.layerName, false\)/)
    },
    60 * 1000,
  )

  test(
    'LAYER-2: library build emits a js module exporting the layer name and importing the emitted layered css',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_emit_test')
      const layerName = getLayerName(path.join(testFolder, 'style.css'))
      const { outputFileSystem } = await compileLayered(testFolder, StyleStrategy.EMIT)
      // emitted paths are relative to `<cwd>/src`; the test folder is outside it, so they stay absolute
      const emittedFolder = testFolder
      const js = outputFileSystem.readFileSync(path.join(emittedFolder, 'style.css.js'), 'utf-8')
      expect(js).toContain("import './style.css.layer.css'")
      expect(js).toContain(`export const layerName = "${layerName}"`)
      expect(js).toContain("import { layersRepository } from '@enhanced-dom/css'")
      expect(js).toContain('export const stylesheet = layersRepository?.getStylesheet(layerName, false)')
      const layerCss = outputFileSystem.readFileSync(path.join(emittedFolder, 'style.css.layer.css'), 'utf-8')
      expect(layerCss).toContain(`@layer ${layerName}`)
      expect(layerCss).not.toContain(':export')
    },
    60 * 1000,
  )

  test(
    'LAYER-3: a stylesheet wrapped in a single @layer block keeps its author-chosen name',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_named_test')
      const { outputFileSystem } = await compileLayered(testFolder, StyleStrategy.EXTRACT, '@layer my-button { .foo { color: red; } }')
      const css = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.css'), 'utf-8')
      expect(css).toMatch(/@media not all\s*{\s*@layer my-button\s*{\s*\.foo/)
      expect(css.match(/@layer/g)).toHaveLength(1)
      expect(outputFileSystem.readFileSync(path.join(testFolder, 'bundle.js'), 'utf-8')).toContain('"my-button"')
    },
    60 * 1000,
  )

  test(
    'LAYER-4: a layer ordering statement next to the content does not count as the author-chosen name',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_statement_test')
      const layerName = getLayerName(path.join(testFolder, 'style.css'))
      const { outputFileSystem } = await compileLayered(testFolder, StyleStrategy.EXTRACT, '@layer a, b; @layer a { .foo { color: red; } }')
      const css = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.css'), 'utf-8')
      expect(css).toMatch(new RegExp(`@media not all\\s*{\\s*@layer ${layerName}\\s*{\\s*@layer a, b`))
    },
    60 * 1000,
  )

  test(
    'LAYER-5: author ICSS exports stay exported (and typed) alongside the layer name',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_typed_test')
      const { outputFileSystem } = await compileLayered(
        testFolder,
        StyleStrategy.EMIT,
        ':export { gap: 2rem; } @layer my-button { .foo { color: red; } }',
        true,
      )
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.js'), 'utf-8')
      expect(js).toContain('export const gap = "2rem"')
      expect(js).toContain('export const layerName = "my-button"')
      const dts = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.d.ts'), 'utf-8')
      expect(dts).toContain('export const gap: string;')
      expect(dts).toContain('export const layerName: string;')
      expect(dts).toContain('export const stylesheet: CSSStyleSheet | undefined;')
      expect(dts).toContain('export const css: string;')
      expect(dts).toContain('export const getCss: () => string;')
    },
    60 * 1000,
  )

  test.each(['layerName', 'layer-name'])(
    'LAYER-6: a layer name exported by the author through ICSS (as %s) names the layer, and is exported only once',
    async (exportName) => {
      const testFolder = path.join(__dirname, `style_layer_exported_${exportName}_test`)
      const { outputFileSystem } = await compileLayered(
        testFolder,
        StyleStrategy.EXTRACT,
        `:export { ${exportName}: my-flip; } .flipper { color: red; }`,
        true,
      )
      const css = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.css'), 'utf-8')
      expect(css).toMatch(/@media not all\s*{\s*@layer my-flip\s*{\s*\.flipper/)
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.js'), 'utf-8')
      expect(js.match(/"my-flip"/g)).toHaveLength(1)
    },
    60 * 1000,
  )

  test(
    'LAYER-7: without extract the layered css is injected through style-loader, still inert and adoptable',
    async () => {
      const testFolder = path.join(__dirname, 'style_layer_inject_test')
      const { outputFileSystem } = await compileLayered(testFolder, StyleStrategy.INJECT, '@layer my-button { .foo { color: red; } }')
      expect(outputFileSystem.existsSync(path.join(testFolder, 'bundle.css'))).toEqual(false)
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.js'), 'utf-8')
      expect(js).toMatch(/@media not all\s*{\s*@layer my-button/)
      expect(js).toContain('injectStylesIntoStyleTag')
      expect(js).toMatch(/layersRepository\?\.getStylesheet\(\S+\.layerName, false\)/)
    },
    60 * 1000,
  )

  test.each([StyleStrategy.EMIT, StyleStrategy.EXTRACT, StyleStrategy.INJECT])(
    'LAYER-8: by default (%s) the raw css is bundled as `css`, without the layer wrapper, and `getCss` falls back to it',
    async (strategy) => {
      const testFolder = path.join(__dirname, `style_layer_css_always_${strategy}_test`)
      const { outputFileSystem } = await compileLayered(testFolder, strategy, '@layer my-button { .foo { color: red; } }')
      const js = outputFileSystem.readFileSync(
        path.join(testFolder, strategy === StyleStrategy.EMIT ? 'style.css.js' : 'bundle.js'),
        'utf-8',
      )
      const cssExport = js.match(/(?:export )?const css = (.*)/)?.[1] ?? ''
      expect(cssExport).toMatch(/^\\?".*\.foo.*color: ?red/)
      expect(cssExport).not.toMatch(/@layer|@media/)
      expect(js).toMatch(/(?:export )?const getCss = \(\) => \(?stylesheet \? (''|\\'\\') : css\)?/)
    },
    60 * 1000,
  )

  test.each([StyleStrategy.EMIT, StyleStrategy.EXTRACT])(
    'LAYER-9: with the fallback raw css export (%s), no css text is bundled: `getCss` reads the layer from the document instead',
    async (strategy) => {
      const testFolder = path.join(__dirname, `style_layer_css_fallback_${strategy}_test`)
      const { outputFileSystem } = await compileStyles(
        testFolder,
        { layer: true, strategy, typedStyles: true, rawCssExport: RawCssExport.FALLBACK },
        '@layer my-button { .foo { color: red; } }',
        strategy === StyleStrategy.EMIT ? ['layerName'] : ['layerName', 'stylesheet', 'getCss'],
      )
      const js = outputFileSystem.readFileSync(
        path.join(testFolder, strategy === StyleStrategy.EMIT ? 'style.css.js' : 'bundle.js'),
        'utf-8',
      )
      expect(js).not.toMatch(/color: ?red/)
      expect(js).not.toMatch(/(?:export )?const css =/)
      expect(js).toMatch(/(?:export )?const getCss = /)
      expect(js).toContain('document.styleSheets')
      const dts = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.d.ts'), 'utf-8')
      expect(dts).toContain('export const getCss: () => string;')
      expect(dts).not.toContain('export const css')
    },
    60 * 1000,
  )

  test(
    'RAW-1: raw css is exported as the `css` string of the js module (and typed), without reaching the dom',
    async () => {
      const testFolder = path.join(__dirname, 'style_raw_test')
      const { outputFileSystem } = await compileStyles(testFolder, { raw: true, typedStyles: true }, '.foo { color: red; }', ['css', 'foo'])
      expect(outputFileSystem.existsSync(path.join(testFolder, 'bundle.css'))).toEqual(false)
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'bundle.js'), 'utf-8')
      expect(js).toContain('color: red')
      expect(js).not.toContain('injectStylesIntoStyleTag')
      const dts = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.d.ts'), 'utf-8')
      expect(dts).toContain('export const css: string;')
      expect(dts).toContain('export const foo: string;')
    },
    60 * 1000,
  )

  test.each([StyleStrategy.EMIT, StyleStrategy.EXTRACT])(
    'RAW-2: raw library build (%s) emits a js module with the css string and the class names, plus its typings',
    async (strategy) => {
      const testFolder = path.join(__dirname, `style_raw_${strategy}_test`)
      const { outputFileSystem } = await compileStyles(testFolder, { raw: true, strategy, typedStyles: true }, '.foo { color: "red"; }', [
        'css',
        'foo',
      ])
      const js = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.js'), 'utf-8')
      // JSON-escaped, so quotes and newlines in the css can't break the module
      expect(js).toMatch(/export const css = ".*color: \\"red\\"/)
      expect(js).toMatch(/export const foo = "foo_\w+"/)
      const dts = outputFileSystem.readFileSync(path.join(testFolder, 'style.css.d.ts'), 'utf-8')
      expect(dts).toContain('export const css: string;')
      expect(dts).toContain('export const foo: string;')
    },
    60 * 1000,
  )

  test('STRATEGY-1: raw and layer cannot be combined', () => {
    expect(() => styleConfigFactory({ raw: true, layer: true })).toThrow(/mutually exclusive/)
  })

  test.each([StyleStrategy.EMIT, StyleStrategy.EXTRACT])('STRATEGY-2: plain css with %s goes to the css bundle', (strategy) => {
    const loaderNames = styleConfigFactory({ strategy }).map((loaderItem) => loaderItem.loader)
    expect(loaderNames).toContain(MiniCssExtractPlugin.loader)
    expect(loaderNames.some((loaderName) => loaderName.includes('EmitStylesLoader'))).toEqual(false)
  })
})
