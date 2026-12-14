import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { TrayApp } from './TrayApp'

describe('TrayApp', () => {
  test('renders idle brand header and core tray menu actions', () => {
    const html = renderToStaticMarkup(createElement(TrayApp))
    expect(html).toContain('SheltBee')
    expect(html).toContain('Включите музыку в плеере')
    expect(html).toContain('Открыть SheltBee')
    expect(html).toContain('Быстрый поиск')
    expect(html).toContain('Динамический остров')
    expect(html).toContain('Закрыть SheltBee')
  })
})
