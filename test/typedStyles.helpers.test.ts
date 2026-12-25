import { unrelatedAssetsRegex } from '../src/configs/typedStyles.helpers'

describe('typed styles config', () => {
  test('TYPED_STYLES-1: keeps the emitted assets of every source when there are several sources', () => {
    const regex = unrelatedAssetsRegex(['./src/a.webcomponent.pcss', './src/index.pcss'])
    expect(regex.test('a.webcomponent.pcss.js')).toBe(false)
    expect(regex.test('a.webcomponent.pcss.layer.css')).toBe(false)
    expect(regex.test('index.pcss.js')).toBe(false)
  })

  test('TYPED_STYLES-2: ignores the bundle assets unrelated to any source', () => {
    const regex = unrelatedAssetsRegex(['./src/a.webcomponent.pcss', './src/index.pcss'])
    expect(regex.test('bundle.js')).toBe(true)
    expect(regex.test('main.css')).toBe(true)
  })

  test('TYPED_STYLES-3: treats regex characters in file names literally', () => {
    const regex = unrelatedAssetsRegex(['./src/a+b.pcss'])
    expect(regex.test('a+b.pcss.js')).toBe(false)
    expect(regex.test('aab.pcss.js')).toBe(true)
  })
})
