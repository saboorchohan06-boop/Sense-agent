import { numberWords, readDay, readTime, resolveTime } from '../src/tools/timeReader';

// A fixed "now": Thursday 3 Dec 2026, 10:00
const now = new Date(2026, 11, 3, 10, 0);

describe('timeReader (tool: time words → clock)', () => {
  test('number words', () => {
    expect(numberWords('seven thirty five')).toBe('7 35');
    expect(numberWords('twenty-five past six')).toBe('25 past 6');
    expect(numberWords('seven oh five')).toBe('7 05');
  });

  test.each([
    ['7', { h: 7, m: 0, period: null }],
    ['7:30', { h: 7, m: 30, period: null }],
    ['seven thirty', { h: 7, m: 30, period: null }],
    ['seven pm', { h: 7, m: 0, period: 'pm' }],
    ['9 p.m.', { h: 9, m: 0, period: 'pm' }],
    ['6 in the morning', { h: 6, m: 0, period: 'am' }],
    ['quarter past 6 in the evening', { h: 6, m: 15, period: 'pm' }],
    ['half past seven', { h: 7, m: 30, period: null }],
    ['quarter to 1', { h: 12, m: 45, period: null }],
    ['ten to five', { h: 4, m: 50, period: null }],
    ['19:00', { h: 19, m: 0, period: null }],
    ['7.40', { h: 7, m: 40, period: null }],
    ['five hundred and thirty', { h: 5, m: 30, period: null }],
    ['1415', { h: 14, m: 15, period: null }],
    ['noon', { h: 12, m: 0, period: 'pm' }],
    ['in the evening', { h: null, m: 0, period: 'pm' }],
    ['2 at night', { h: 2, m: 0, period: 'am' }],
  ])('readTime(%s)', (words, want) => {
    expect(readTime(words)).toEqual(want);
  });

  test('relative and nothing', () => {
    expect(readTime('in 10 minutes')?.inMinutes).toBe(10);
    expect(readTime('in an hour')?.inMinutes).toBe(60);
    expect(readTime('take my tablets')).toBeNull();
  });

  test('days', () => {
    expect(readDay('tomorrow', now)).toBe(1);
    expect(readDay('the day after tomorrow', now)).toBe(2);
    expect(readDay('tonight', now)).toBe(0);
    expect(readDay('friday', now)).toBe(1);
    expect(readDay('sunday', now)).toBe(3);
    expect(readDay('5th of March', now)).toBe('unknown');
    expect(readDay(undefined, now)).toBeNull();
  });

  test('resolve: clear times', () => {
    expect(resolveTime('7:30 pm', undefined, now)).toEqual({ kind: 'ok', hhmm: '19:30', day: 0 });
    expect(resolveTime('6 in the morning', undefined, now)).toEqual({ kind: 'ok', hhmm: '06:00', day: 1 });
    expect(resolveTime('19:00', 'today', now)).toEqual({ kind: 'ok', hhmm: '19:00', day: 0 });
    expect(resolveTime('9', 'tonight', now)).toEqual({ kind: 'ok', hhmm: '21:00', day: 0 });
    expect(resolveTime('in 30 minutes', undefined, now)).toEqual({ kind: 'ok', hhmm: '10:30', day: 0 });
  });

  test('resolve: asks morning or evening, then uses the answer', () => {
    expect(resolveTime('7:30', undefined, now)).toEqual({ kind: 'askPeriod', h: 7, m: 30 });
    expect(resolveTime('in the morning', undefined, now, { h: 7, m: 30 })).toEqual({ kind: 'ok', hhmm: '07:30', day: 1 });
    expect(resolveTime('evening', undefined, now, { h: 7, m: 30 })).toEqual({ kind: 'ok', hhmm: '19:30', day: 0 });
  });

  test('resolve: a day the Clock alarm cannot reach', () => {
    expect(resolveTime('7:30 am', 'the day after tomorrow', now)).toEqual({ kind: 'tooFar', hhmm: '07:30', day: 2 });
    expect(resolveTime('9 pm', 'tomorrow', now)).toEqual({ kind: 'tooFar', hhmm: '21:00', day: 1 });
    expect(resolveTime('7 am', 'tomorrow', now)).toEqual({ kind: 'ok', hhmm: '07:00', day: 1 });
    expect(resolveTime('the meeting', undefined, now)).toEqual({ kind: 'unreadable' });
  });
});
