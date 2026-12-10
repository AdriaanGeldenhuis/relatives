'use strict';

// Quick add for Schedule: turns a line such as "Dentist tomorrow 14:30 @Sam" into event fields.
// Pure parsing, no network or page access, so tests/schedule-quick-add.test.cjs can run it in Node.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.RelativesQuickAdd = api;
})(typeof self !== 'undefined' ? self : this, () => {
    const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const SHORT_DAYS = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
    const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
    const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
    const KINDS = {
        todo: 'todo', task: 'todo', work: 'work', study: 'study', school: 'study', church: 'church', event: 'event',
        focus: 'focus', break: 'break', birthday: 'birthday', anniversary: 'anniversary', holiday: 'holiday',
        family: 'family_event', reminder: 'reminder', date: 'date'
    };
    const REPEATS = { day: 'daily', weekday: 'weekdays', week: 'weekly', month: 'monthly', year: 'yearly' };
    // A token ends at a space or a closing comma or full stop (the text is padded with spaces).
    const END = '(?=[\\s,.;!?])';

    const pad = number => String(number).padStart(2, '0');
    const time = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

    function shift(date, days) {
        const value = new Date(date + 'T12:00:00Z');
        value.setUTCDate(value.getUTCDate() + days);
        return value.toISOString().slice(0, 10);
    }

    function weekday(date) {
        return new Date(date + 'T12:00:00Z').getUTCDay();
    }

    // The next such weekday from today; today itself counts unless strictlyAfter.
    function upcoming(today, day, strictlyAfter = false) {
        let days = (day - weekday(today) + 7) % 7;
        if (days === 0 && strictlyAfter) days = 7;
        return shift(today, days);
    }

    function calendarDate(year, month, day) {
        const value = new Date(Date.UTC(year, month - 1, day, 12));
        return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day
            ? `${year}-${pad(month)}-${pad(day)}` : null;
    }

    // "24 dec" without a year means the next 24 December, this year or next ("29 feb": the next leap year).
    function dayOfMonth(today, day, monthName, year) {
        const month = MONTHS[monthName.slice(0, 4).toLowerCase()] ?? MONTHS[monthName.slice(0, 3).toLowerCase()];
        if (year) return calendarDate(Number(year), month, Number(day));
        const thisYear = Number(today.slice(0, 4));
        for (let next = thisYear; next <= thisYear + 4; next++) {
            const date = calendarDate(next, month, Number(day));
            if (date && date >= today) return date;
        }
        return null;
    }

    // Minutes after midnight, or null. Without am or pm, "at 3" means 15:00: from 1 to 7 is the afternoon.
    function clock(hours, minutes, meridiem, guessAfternoon = false) {
        let hour = Number(hours);
        const minute = Number(minutes || 0);
        if (minute > 59) return null;
        if (meridiem) {
            if (hour < 1 || hour > 12) return null;
            hour %= 12;
            if (meridiem.toLowerCase() === 'pm') hour += 12;
        } else if (hour > 23) {
            return null;
        } else if (guessAfternoon && hour >= 1 && hour <= 7) {
            hour += 12;
        }
        return hour * 60 + minute;
    }

    function findMember(token, members) {
        const wanted = token.toLowerCase();
        const matches = members.filter(member => {
            const name = String(member.name).toLowerCase();
            return name === wanted || name.split(/\s+/).some(part => part.startsWith(wanted));
        });
        return matches.length === 1 ? matches[0] : null;
    }

    /**
     * @param {string} input
     * @param {object} context { date: the day on show (Y-m-d), today (Y-m-d), members: [{ id, name }] }
     * @returns {object} { title, date, endDate, allDay, startTime, endTime, kind, priority, assignee, assigneeName,
     *                     repeat, dateGiven }
     */
    function parse(input, { date: base, today, members = [] } = {}) {
        let text = ` ${String(input ?? '').replace(/\s+/g, ' ').trim()} `;
        const result = {
            title: '', date: base, endDate: base, allDay: true, startTime: '', endTime: '', kind: 'todo', priority: 'medium',
            assignee: '', assigneeName: '', repeat: '', dateGiven: false
        };
        let date = null;
        let start = null;
        let end = null;
        let length = null;
        let evening = false;
        let repeatDay = null;
        const take = (pattern, handle) => {
            text = text.replace(pattern, (...match) => (handle(...match) === false ? match[0] : ' '));
        };

        take(/\s@([\p{L}\p{N}][\p{L}\p{N}._'-]*)/gu, (match, token) => {
            const member = !result.assignee && findMember(token, members);
            if (!member) return false;
            result.assignee = String(member.id);
            result.assigneeName = member.name;
        });
        take(new RegExp(`\\s#([a-z_]+)${END}`, 'gi'), (match, tag) => {
            const kind = KINDS[tag.toLowerCase()];
            if (!kind) return false;
            result.kind = kind;
        });
        take(new RegExp(`\\s(!{1,3})${END}`, 'g'), (match, marks) => {
            result.priority = marks.length > 1 ? 'urgent' : 'high';
        });
        take(new RegExp(`\\s(?:every|each)\\s+(day|weekday|week|month|year|${WEEKDAYS.join('|')})s?${END}`, 'gi'), (match, unit) => {
            if (result.repeat) return false;
            const word = unit.toLowerCase();
            result.repeat = REPEATS[word] || 'weekly';
            if (!REPEATS[word]) repeatDay = WEEKDAYS.indexOf(word);
        });

        // Days: only the first one counts.
        const setDate = value => {
            if (date || !value) return false;
            date = value;
        };
        take(new RegExp(`\\s(\\d{4})-(\\d{2})-(\\d{2})${END}`, 'g'), (match, year, month, day) =>
            setDate(calendarDate(Number(year), Number(month), Number(day))));
        take(new RegExp(`\\s(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?:\\s+(\\d{4}))?${END}`, 'gi'),
            (match, day, month, year) => setDate(dayOfMonth(today, day, month, year)));
        take(new RegExp(`\\s(?:on\\s+)?${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?${END}`, 'gi'),
            (match, month, day, year) => setDate(dayOfMonth(today, day, month, year)));
        take(new RegExp(`\\s(?:the\\s+)?day\\s+after\\s+tomorrow${END}`, 'gi'), () => setDate(shift(today, 2)));
        take(new RegExp(`\\s(today|tonight|tomorrow|tomorow|tmrw|tmr)${END}`, 'gi'), (match, word) => {
            const lower = word.toLowerCase();
            if (setDate(lower === 'today' || lower === 'tonight' ? today : shift(today, 1)) === false) return false;
            evening = lower === 'tonight';
        });
        take(new RegExp(`\\snext\\s+week${END}`, 'gi'), () => setDate(shift(today, 7)));
        take(new RegExp(`\\s(?:this\\s+)?weekend${END}`, 'gi'), () => setDate(weekday(today) === 0 ? today : upcoming(today, 6)));
        take(new RegExp(`\\sin\\s+(\\d{1,3})\\s+(day|week)s?${END}`, 'gi'), (match, count, unit) =>
            setDate(shift(today, Number(count) * (unit.toLowerCase() === 'week' ? 7 : 1))));
        take(new RegExp(`\\s(on\\s+|next\\s+|this\\s+)?(${WEEKDAYS.join('|')})${END}`, 'gi'), (match, prefix, day) =>
            setDate(upcoming(today, WEEKDAYS.indexOf(day.toLowerCase()), /next/i.test(prefix || ''))));
        // Short names on their own too ("sat 8pm"), except "sun", which is too often just a word.
        take(new RegExp(`\\s(on\\s+|next\\s+|this\\s+)?(${Object.keys(SHORT_DAYS).join('|')})${END}`, 'gi'), (match, prefix, day) => {
            if (!prefix && day.toLowerCase() === 'sun') return false;
            return setDate(upcoming(today, SHORT_DAYS[day.toLowerCase()], /next/i.test(prefix || '')));
        });

        // Times: a range ("2-4pm", "14:00 to 15:30"), or one time ("14:30", "9am", "at 3"), and "for 30 min".
        const T = '(\\d{1,2})(?:[:h.](\\d{2}))?\\s*(am|pm)?';
        take(new RegExp(`\\s(?:from\\s+)?${T}\\s*(?:-|–|to|until|till)\\s*${T}${END}`, 'gi'),
            (match, h1, m1, mer1, h2, m2, mer2) => {
                if (start !== null || !(m1 || m2 || mer1 || mer2)) return false;
                let to = clock(h2, m2, mer2);
                let from = clock(h1, m1, mer1 || mer2);
                if (from !== null && to !== null && !mer1 && mer2 && from >= to) from = clock(h1, m1, mer2 === 'pm' ? 'am' : 'pm');
                // "9am-5": an end without am or pm is the first reading of it after the start ("2pm-4" is 16:00).
                if (from !== null && to !== null && !mer2 && Number(h2) <= 12 && to <= from && to + 720 > from) to += 720;
                if (from === null || to === null) return false;
                start = from;
                end = to;
            });
        take(new RegExp(`\\sfor\\s+(\\d+(?:[.,]\\d+)?)\\s*(h|hrs?|hours?|m|mins?|minutes?)(?:\\s*(\\d{1,2})\\s*(?:m|mins?|minutes?)?)?${END}`, 'gi'),
            (match, amount, unit, extra) => {
                if (length !== null) return false;
                const value = Number(amount.replace(',', '.'));
                length = Math.round(/^h/i.test(unit) ? value * 60 + Number(extra || 0) : value);
                if (!(length > 0 && length <= 24 * 60)) {
                    length = null;
                    return false;
                }
            });
        const single = (hours, minutes, meridiem, guess) => {
            let value = start === null ? clock(hours, minutes, meridiem, guess) : null;
            if (value === null) return false;
            // "tonight at 8" is 20:00, not 08:00.
            if (evening && !meridiem && Number(hours) >= 1 && Number(hours) <= 11 && value < 720) value += 720;
            start = value;
        };
        take(new RegExp(`\\s(?:at\\s+)?(\\d{1,2})[:h](\\d{2})\\s*(am|pm)?${END}`, 'gi'), (match, h, m, mer) => single(h, m, mer));
        take(new RegExp(`\\s(?:at\\s+)?(\\d{1,2})(?:\\.(\\d{2}))?\\s*(am|pm)${END}`, 'gi'), (match, h, m, mer) => single(h, m, mer));
        take(new RegExp(`\\sat\\s+(\\d{1,2})(?:\\.(\\d{2}))?${END}`, 'gi'), (match, h, m) => single(h, m, '', true));
        take(new RegExp(`\\s(?:at\\s+)?(noon|midday)${END}`, 'gi'), () => single(12, 0, ''));

        result.dateGiven = Boolean(date);
        result.date = date || (repeatDay !== null ? upcoming(today, repeatDay) : base);
        if (start === null && evening) start = 19 * 60;
        if (start !== null) {
            result.allDay = false;
            let finish = end ?? start + (length ?? 60);
            if (end !== null && length === null && end <= start) finish = end + 24 * 60;
            if (end === null && length === null && finish >= 24 * 60) finish = 24 * 60 - 1;
            result.startTime = time(start);
            result.endTime = time(finish % (24 * 60));
            result.endDate = finish >= 24 * 60 ? shift(result.date, 1) : result.date;
        } else {
            result.endDate = result.date;
        }

        let title = text.replace(/\s+/g, ' ').trim();
        for (let previous = ''; previous !== title;) {
            previous = title;
            title = title.replace(/^(?:at|on|from|for|by|in|every)\s+/i, '')
                .replace(/\s+(?:at|on|from|for|by|in|every)$/i, '')
                .replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '');
        }
        result.title = title;
        return result;
    }

    return { parse, shift, upcoming };
});
