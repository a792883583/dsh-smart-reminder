import test from 'node:test'
import assert from 'node:assert/strict'
import { GLOBAL_SOLAR_FESTIVALS, getActiveLang, initI18n, t } from './i18n.ts'

function createLocale(initial: string) {
  let active = initial
  let onChange: (() => void) | undefined
  return {
    service: {
      getLocale(): { active: string } {
        return { active }
      },
      subscribe(fn: () => void): () => void {
        onChange = fn
        return () => { onChange = undefined }
      },
    },
    set(next: string): void {
      active = next
      onChange?.()
    },
  }
}

test('t 返回三语文案、缺失键回退并替换参数', () => {
  assert.equal(t('app.title', 'zh'), '智能提醒日历')
  assert.equal(t('app.title', 'en'), 'Smart Reminder Calendar')
  assert.equal(t('app.title', 'es'), 'Calendario y Recordatorios')
  assert.equal(t('not.exist', 'zh'), 'not.exist')
  assert.equal(t('stats.summary', 'zh', { total: 3, rate: 67 }), '本月 3 项 · 完成率 67%')
  assert.equal(t('banner.missed', 'en', { n: 2 }), '⚠️ 2 missed reminder(s) while offline (caught up)')
  assert.equal(t('stats.summary', 'en', { total: 10, rate: 100 }), '10 tasks · 100% done')
})

test('getActiveLang 识别 zh/en/es 并对未知语言回退 en', () => {
  initI18n(createLocale('zh-CN').service)
  assert.equal(getActiveLang(), 'zh')

  initI18n(createLocale('en-US').service)
  assert.equal(getActiveLang(), 'en')

  initI18n(createLocale('es-MX').service)
  assert.equal(getActiveLang(), 'es')

  initI18n(createLocale('fr-FR').service)
  assert.equal(getActiveLang(), 'en')
})

test('locale 服务更新会刷新当前语言', () => {
  const locale = createLocale('zh-CN')
  initI18n(locale.service)
  assert.equal(getActiveLang(), 'zh')

  locale.set('en-US')
  assert.equal(getActiveLang(), 'en')
  assert.equal(t('btn.save', getActiveLang()), 'Save')

  locale.set('es')
  assert.equal(getActiveLang(), 'es')
  assert.equal(t('btn.save', getActiveLang()), 'Guardar')
})

test('GLOBAL_SOLAR_FESTIVALS 提供英文与西文名称', () => {
  assert.deepEqual(GLOBAL_SOLAR_FESTIVALS['1225'], { en: 'Christmas', es: 'Navidad' })
  assert.equal(GLOBAL_SOLAR_FESTIVALS['0101'].en, "New Year's")
})
