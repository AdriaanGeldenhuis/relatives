const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parse, upcoming } = require('../schedule/js/quick-add.js');

// Thursday 10 December 2026, with the agenda on the same day.
const context = {
    date: '2026-12-10',
    today: '2026-12-10',
    members: [{ id: '9001', name: 'Alex Tester' }, { id: '9002', name: 'Sam Tester' }, { id: '9003', name: 'Samantha Ross' }]
};
const read = text => parse(text, context);

test('a plain title is an all-day to-do on the day on show', () => {
    const fields = parse('Buy milk', { ...context, date: '2026-12-14' });
    assert.equal(fields.title, 'Buy milk');
    assert.equal(fields.date, '2026-12-14');
    assert.equal(fields.endDate, '2026-12-14');
    assert.equal(fields.allDay, true);
    assert.equal(fields.kind, 'todo');
    assert.equal(fields.priority, 'medium');
    assert.equal(fields.dateGiven, false);
});

test('reads relative days from today, not from the day on show', () => {
    const other = { ...context, date: '2027-03-01' };
    assert.equal(parse('Call bank tomorrow', other).date, '2026-12-11');
    assert.equal(parse('Call bank today', other).date, '2026-12-10');
    assert.equal(read('Call bank tmrw').date, '2026-12-11');
    assert.equal(read('Call bank the day after tomorrow').date, '2026-12-12');
    assert.equal(read('Shopping in 3 days').date, '2026-12-13');
    assert.equal(read('Review in 2 weeks').date, '2026-12-24');
    assert.equal(read('Plan next week').date, '2026-12-17');
});

test('weekdays mean the next such day, and "next" skips today', () => {
    assert.equal(read('Swim friday').date, '2026-12-11');
    assert.equal(read('Swim thursday').date, '2026-12-10');
    assert.equal(read('Swim next thursday').date, '2026-12-17');
    assert.equal(read('Meeting next monday').date, '2026-12-14');
    assert.equal(read('Braai on sat').date, '2026-12-12');
    assert.equal(read('Braai sat').date, '2026-12-12');
    assert.equal(read('Sun hat').title, 'Sun hat');
    assert.equal(read('Sun hat').dateGiven, false);
    assert.equal(upcoming('2026-12-13', 0), '2026-12-13');
    assert.equal(upcoming('2026-12-13', 0, true), '2026-12-20');
});

test('reads calendar dates, rolling a past day without a year into next year', () => {
    assert.equal(read('Christmas lunch 25 december').date, '2026-12-25');
    assert.equal(read('Christmas lunch Dec 25').date, '2026-12-25');
    assert.equal(read('Pay rent 1 dec').date, '2027-12-01');
    assert.equal(read('Trip 3 jan 2028').date, '2028-01-03');
    assert.equal(read('Report due 2027-01-15').date, '2027-01-15');
    assert.equal(read('Leap 29 feb').date, '2028-02-29');
    const impossible = read('Party 31 feb');
    assert.equal(impossible.dateGiven, false);
    assert.equal(impossible.date, '2026-12-10');
});

test('reads times, ranges and lengths', () => {
    let fields = read('Dentist tomorrow 14:30');
    assert.deepEqual([fields.allDay, fields.startTime, fields.endTime, fields.date, fields.title], [false, '14:30', '15:30', '2026-12-11', 'Dentist']);
    fields = read('Gym 6am for 45 min');
    assert.deepEqual([fields.startTime, fields.endTime], ['06:00', '06:45']);
    fields = read('Study for 2h at 9');
    assert.deepEqual([fields.startTime, fields.endTime, fields.title], ['09:00', '11:00', 'Study']);
    fields = read('Study 9:00 for 1.5 hours');
    assert.deepEqual([fields.startTime, fields.endTime], ['09:00', '10:30']);
    fields = read('Meeting 2-4pm');
    assert.deepEqual([fields.startTime, fields.endTime], ['14:00', '16:00']);
    fields = read('Shift 11am-2pm');
    assert.deepEqual([fields.startTime, fields.endTime], ['11:00', '14:00']);
    fields = read('Workshop 14:00 to 15:30');
    assert.deepEqual([fields.startTime, fields.endTime], ['14:00', '15:30']);
    fields = read('Call mom at 3');
    assert.deepEqual([fields.startTime, fields.title], ['15:00', 'Call mom']);
    fields = read('Run at 6');
    assert.equal(fields.startTime, '18:00');
    fields = read('Run at 9');
    assert.equal(fields.startTime, '09:00');
    fields = read('Lunch at noon');
    assert.deepEqual([fields.startTime, fields.title], ['12:00', 'Lunch']);
    fields = read('Trip 10.30am friday');
    assert.deepEqual([fields.startTime, fields.date], ['10:30', '2026-12-11']);
    fields = read('Read book tonight');
    assert.deepEqual([fields.startTime, fields.date, fields.title], ['19:00', '2026-12-10', 'Read book']);
});

test('an end without am or pm follows the start, and tonight means the evening', () => {
    let fields = read('Work 9am-5');
    assert.deepEqual([fields.startTime, fields.endTime, fields.endDate], ['09:00', '17:00', '2026-12-10']);
    fields = read('Visit 2pm to 4');
    assert.deepEqual([fields.startTime, fields.endTime, fields.endDate], ['14:00', '16:00', '2026-12-10']);
    fields = read('Late 22:00 to 1');
    assert.deepEqual([fields.endTime, fields.endDate], ['01:00', '2026-12-11']);
    fields = read('Dinner tonight at 8');
    assert.deepEqual([fields.startTime, fields.date], ['20:00', '2026-12-10']);
    assert.equal(read('Movie tonight 8:30').startTime, '20:30');
    assert.equal(read('Bed tonight at 11pm').startTime, '23:00');
    assert.equal(read('Walk tomorrow at 8').startTime, '08:00');
});

test('an event past midnight ends the next day, and a late start without an end stays on its day', () => {
    let fields = read('Party sat 8pm-1am');
    assert.deepEqual([fields.date, fields.startTime, fields.endTime, fields.endDate], ['2026-12-12', '20:00', '01:00', '2026-12-13']);
    fields = read('Night shift 22:00 for 3h');
    assert.deepEqual([fields.startTime, fields.endTime, fields.endDate], ['22:00', '01:00', '2026-12-11']);
    fields = read('Movie 23:30');
    assert.deepEqual([fields.startTime, fields.endTime, fields.endDate], ['23:30', '23:59', '2026-12-10']);
});

test('leaves numbers that are not times in the title', () => {
    assert.equal(read('Buy 3 apples').title, 'Buy 3 apples');
    assert.equal(read('Buy 3 apples').allDay, true);
    assert.equal(read('Read chapter 12-14').title, 'Read chapter 12-14');
    assert.equal(read('Read chapter 12-14').allDay, true);
    assert.equal(read('Pack for camp').title, 'Pack for camp');
    assert.equal(read('Invalid 25:00').allDay, true);
});

test('assigns family members, types and priority', () => {
    let fields = read('Dentist tomorrow 14:30 @Alex');
    assert.deepEqual([fields.assignee, fields.assigneeName, fields.title], ['9001', 'Alex Tester', 'Dentist']);
    fields = read('Lift club @ross');
    assert.equal(fields.assignee, '9003');
    // "Sam" fits both Sam Tester and Samantha Ross, so nobody is guessed and the text stays.
    fields = read('Lift club @sam');
    assert.deepEqual([fields.assignee, fields.title], ['', 'Lift club @sam']);
    fields = read('Email boss@work.example');
    assert.equal(fields.title, 'Email boss@work.example');
    fields = read('Report #work !');
    assert.deepEqual([fields.kind, fields.priority, fields.title], ['work', 'high', 'Report']);
    fields = read('Tax return !! #study');
    assert.deepEqual([fields.kind, fields.priority], ['study', 'urgent']);
    fields = read('Party #family');
    assert.equal(fields.kind, 'family_event');
    fields = read('Song #1 hits');
    assert.deepEqual([fields.kind, fields.title], ['todo', 'Song #1 hits']);
    assert.equal(read('Wow!').title, 'Wow!');
});

test('reads repeats, starting a weekday repeat on its next day', () => {
    let fields = read('Gym every weekday 6am');
    assert.deepEqual([fields.repeat, fields.date, fields.title], ['weekdays', '2026-12-10', 'Gym']);
    fields = read('Water plants every friday');
    assert.deepEqual([fields.repeat, fields.date, fields.allDay, fields.title], ['weekly', '2026-12-11', true, 'Water plants']);
    fields = read('Rent every month 1 jan');
    assert.deepEqual([fields.repeat, fields.date], ['monthly', '2027-01-01']);
    assert.equal(read('Vitamins every day at 8').repeat, 'daily');
    assert.equal(read('Birthday every year 3 march').repeat, 'yearly');
});

test('trims joining words left at the ends of the title', () => {
    assert.equal(read('Dentist on friday at 10am').title, 'Dentist');
    assert.equal(read('Dentist, tomorrow').title, 'Dentist');
    assert.equal(read('tomorrow at 9 standup').title, 'standup');
    assert.equal(read('tomorrow').title, '');
});
