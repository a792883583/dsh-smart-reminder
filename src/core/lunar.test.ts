import test from 'node:test'
import assert from 'node:assert/strict'
import { getLunarInfo } from './lunar.ts'

test('春节：多个已知年份均为正月初一', () => {
  const dates = [
    [1900, 1, 31],
    [2023, 1, 22],
    [2024, 2, 10],
    [2025, 1, 29],
    [2026, 2, 17],
    [2027, 2, 6],
    [2028, 1, 26],
  ] as const

  for (const [year, month, day] of dates) {
    const result = getLunarInfo(year, month, day)
    assert.equal(result.lunarMonth, 1, `${year}-${month}-${day}`)
    assert.equal(result.lunarDay, 1, `${year}-${month}-${day}`)
    assert.equal(result.isLeap, false)
    assert.equal(result.lunarMonthStr, '正月')
    assert.equal(result.lunarDayStr, '初一')
    assert.equal(result.festivalOrDay, '春节')
    assert.equal(result.isSpecial, true)
  }
})

test('农历年跨公历年：除夕与春节的 lunarYear 切换', () => {
  const eve = getLunarInfo(2026, 2, 16)
  assert.equal(eve.lunarYear, 2025)
  assert.equal(eve.lunarMonth, 12)
  assert.equal(eve.lunarDay, 29)
  assert.equal(eve.lunarMonthStr, '腊月')
  assert.equal(eve.lunarDayStr, '廿九')
  assert.equal(eve.isSpecial, false)

  const newYear = getLunarInfo(2026, 2, 17)
  assert.equal(newYear.lunarYear, 2026)
  assert.equal(newYear.lunarMonth, 1)
  assert.equal(newYear.lunarDay, 1)
})

test('闰月：2023 闰二月前后的日期换算与标记', () => {
  const beforeLeap = getLunarInfo(2023, 3, 21)
  assert.equal(beforeLeap.lunarMonth, 2)
  assert.equal(beforeLeap.lunarDay, 30)
  assert.equal(beforeLeap.isLeap, false)
  assert.equal(beforeLeap.lunarMonthStr, '二月')
  assert.equal(beforeLeap.lunarDayStr, '三十')

  const leapStart = getLunarInfo(2023, 3, 22)
  assert.equal(leapStart.lunarMonth, 2)
  assert.equal(leapStart.lunarDay, 1)
  assert.equal(leapStart.isLeap, true)
  assert.equal(leapStart.lunarMonthStr, '闰二月')
  assert.equal(leapStart.lunarDayStr, '初一')

  const leapEnd = getLunarInfo(2023, 4, 19)
  assert.equal(leapEnd.lunarMonth, 2)
  assert.equal(leapEnd.lunarDay, 29)
  assert.equal(leapEnd.isLeap, true)
  assert.equal(leapEnd.lunarMonthStr, '闰二月')
  assert.equal(leapEnd.lunarDayStr, '廿九')

  const afterLeap = getLunarInfo(2023, 4, 20)
  assert.equal(afterLeap.lunarMonth, 3)
  assert.equal(afterLeap.lunarDay, 1)
  assert.equal(afterLeap.isLeap, false)
  assert.equal(afterLeap.lunarMonthStr, '三月')
  assert.equal(afterLeap.lunarDayStr, '初一')
  assert.equal(afterLeap.festivalOrDay, '三月')
  assert.equal(afterLeap.isSpecial, true)
})

test('闰四月：2020-05-23 为闰四月初一', () => {
  const result = getLunarInfo(2020, 5, 23)
  assert.equal(result.lunarMonth, 4)
  assert.equal(result.lunarDay, 1)
  assert.equal(result.isLeap, true)
  assert.equal(result.lunarMonthStr, '闰四月')
  assert.equal(result.lunarDayStr, '初一')
})

test('中秋节：2024/2025/2026 均为八月十五', () => {
  const dates = [
    [2024, 9, 17],
    [2025, 10, 6],
    [2026, 9, 25],
  ] as const

  for (const [year, month, day] of dates) {
    const result = getLunarInfo(year, month, day)
    assert.equal(result.lunarMonth, 8)
    assert.equal(result.lunarDay, 15)
    assert.equal(result.lunarMonthStr, '八月')
    assert.equal(result.lunarDayStr, '十五')
    assert.equal(result.festivalOrDay, '中秋节')
    assert.equal(result.isSpecial, true)
  }
})

test('端午节：2024/2025/2026 均为五月初五', () => {
  const dates = [
    [2024, 6, 10],
    [2025, 5, 31],
    [2026, 6, 19],
  ] as const

  for (const [year, month, day] of dates) {
    const result = getLunarInfo(year, month, day)
    assert.equal(result.lunarMonth, 5)
    assert.equal(result.lunarDay, 5)
    assert.equal(result.lunarMonthStr, '五月')
    assert.equal(result.lunarDayStr, '初五')
    assert.equal(result.festivalOrDay, '端午节')
    assert.equal(result.isSpecial, true)
  }
})

test('其他农历节日：元宵节、重阳节', () => {
  const lantern = getLunarInfo(2025, 2, 12)
  assert.equal(lantern.lunarMonth, 1)
  assert.equal(lantern.lunarDay, 15)
  assert.equal(lantern.festivalOrDay, '元宵节')
  assert.equal(lantern.isSpecial, true)

  const doubleNinth = getLunarInfo(2024, 10, 11)
  assert.equal(doubleNinth.lunarMonth, 9)
  assert.equal(doubleNinth.lunarDay, 9)
  assert.equal(doubleNinth.festivalOrDay, '重阳节')
  assert.equal(doubleNinth.isSpecial, true)
})

test('固定公历节日：元旦、妇女节、劳动节、国庆节', () => {
  const cases = [
    [[2026, 1, 1], '元旦'],
    [[2026, 3, 8], '妇女节'],
    [[2026, 5, 1], '劳动节'],
    [[2026, 10, 1], '国庆节'],
  ] as const

  for (const [[year, month, day], festival] of cases) {
    const result = getLunarInfo(year, month, day)
    assert.equal(result.festivalOrDay, festival)
    assert.equal(result.isSpecial, true)
  }
})

test('普通日返回农历日名，初一返回月名并标为特殊日', () => {
  const ordinary = getLunarInfo(2026, 10, 2)
  assert.equal(ordinary.lunarYear, 2026)
  assert.equal(ordinary.lunarMonth, 8)
  assert.equal(ordinary.lunarDay, 22)
  assert.equal(ordinary.lunarMonthStr, '八月')
  assert.equal(ordinary.lunarDayStr, '廿二')
  assert.equal(ordinary.festivalOrDay, '廿二')
  assert.equal(ordinary.isSpecial, false)

  const firstDay = getLunarInfo(2024, 12, 31)
  assert.equal(firstDay.lunarMonth, 12)
  assert.equal(firstDay.lunarDay, 1)
  assert.equal(firstDay.lunarMonthStr, '腊月')
  assert.equal(firstDay.lunarDayStr, '初一')
  assert.equal(firstDay.festivalOrDay, '腊月')
  assert.equal(firstDay.isSpecial, true)
})
