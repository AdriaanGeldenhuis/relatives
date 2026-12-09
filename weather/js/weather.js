'use strict';

(() => {
    const app = document.getElementById('weatherApp');
    if (!app) return;

    const places = [
        { name: 'Johannesburg', state: 'Gauteng', country: 'ZA', lat: -26.2041, lon: 28.0473 },
        { name: 'Cape Town', state: 'Western Cape', country: 'ZA', lat: -33.9249, lon: 18.4241 },
        { name: 'Durban', state: 'KwaZulu-Natal', country: 'ZA', lat: -29.8587, lon: 31.0218 },
        { name: 'Pretoria', state: 'Gauteng', country: 'ZA', lat: -25.7461, lon: 28.1881 },
        { name: 'Gqeberha', alias: 'Port Elizabeth', state: 'Eastern Cape', country: 'ZA', lat: -33.9608, lon: 25.6022 },
        { name: 'Bloemfontein', state: 'Free State', country: 'ZA', lat: -29.0852, lon: 26.1596 },
        { name: 'East London', state: 'Eastern Cape', country: 'ZA', lat: -33.0153, lon: 27.9116 },
        { name: 'Kimberley', state: 'Northern Cape', country: 'ZA', lat: -28.7282, lon: 24.7499 },
        { name: 'Polokwane', state: 'Limpopo', country: 'ZA', lat: -23.9045, lon: 29.4689 },
        { name: 'Mbombela', alias: 'Nelspruit', state: 'Mpumalanga', country: 'ZA', lat: -25.4653, lon: 30.9785 },
        { name: 'Pietermaritzburg', state: 'KwaZulu-Natal', country: 'ZA', lat: -29.6006, lon: 30.3794 },
        { name: 'Rustenburg', state: 'North West', country: 'ZA', lat: -25.6668, lon: 27.2419 },
        { name: 'George', state: 'Western Cape', country: 'ZA', lat: -33.9631, lon: 22.4617 },
        { name: 'Stellenbosch', state: 'Western Cape', country: 'ZA', lat: -33.9346, lon: 18.8668 },
        { name: 'Sandton', state: 'Gauteng', country: 'ZA', lat: -26.1076, lon: 28.0567 },
        { name: 'Soweto', state: 'Gauteng', country: 'ZA', lat: -26.2227, lon: 27.8577 },
        { name: 'Centurion', state: 'Gauteng', country: 'ZA', lat: -25.8603, lon: 28.1894 },
        { name: 'Benoni', state: 'Gauteng', country: 'ZA', lat: -26.1887, lon: 28.3211 },
        { name: 'Roodepoort', state: 'Gauteng', country: 'ZA', lat: -26.1625, lon: 27.8728 },
        { name: 'Midrand', state: 'Gauteng', country: 'ZA', lat: -25.9891, lon: 28.1268 },
        { name: 'Vereeniging', state: 'Gauteng', country: 'ZA', lat: -26.6736, lon: 27.9318 },
        { name: 'Welkom', state: 'Free State', country: 'ZA', lat: -27.9778, lon: 26.7358 },
        { name: 'Richards Bay', state: 'KwaZulu-Natal', country: 'ZA', lat: -28.7807, lon: 32.0383 },
        { name: 'Vanderbijlpark', state: 'Gauteng', country: 'ZA', lat: -26.7117, lon: 27.8381 },
        { name: 'Krugersdorp', state: 'Gauteng', country: 'ZA', lat: -26.1027, lon: 27.7666 },
        { name: 'Upington', state: 'Northern Cape', country: 'ZA', lat: -28.4478, lon: 21.2561 },
        { name: 'Paarl', state: 'Western Cape', country: 'ZA', lat: -33.7342, lon: 18.9622 },
        { name: 'Potchefstroom', state: 'North West', country: 'ZA', lat: -26.7145, lon: 27.0970 },
        { name: 'eMalahleni', alias: 'Witbank', state: 'Mpumalanga', country: 'ZA', lat: -25.8708, lon: 29.2347 },
        { name: 'Klerksdorp', state: 'North West', country: 'ZA', lat: -26.8667, lon: 26.6667 },
        { name: 'Alberton', state: 'Gauteng', country: 'ZA', lat: -26.2678, lon: 28.1222 },
        { name: 'Boksburg', state: 'Gauteng', country: 'ZA', lat: -26.2123, lon: 28.2555 },
        { name: 'Germiston', state: 'Gauteng', country: 'ZA', lat: -26.2155, lon: 28.1676 },
        { name: 'Randburg', state: 'Gauteng', country: 'ZA', lat: -26.0936, lon: 28.0064 },
        { name: 'Springs', state: 'Gauteng', country: 'ZA', lat: -26.2547, lon: 28.4428 },
        { name: 'Kariega', alias: 'Uitenhage', state: 'Eastern Cape', country: 'ZA', lat: -33.7667, lon: 25.4000 },
        { name: 'Newcastle', state: 'KwaZulu-Natal', country: 'ZA', lat: -27.7500, lon: 29.9333 },
        { name: 'Makhanda', alias: 'Grahamstown', state: 'Eastern Cape', country: 'ZA', lat: -33.3042, lon: 26.5312 },
        { name: 'Knysna', state: 'Western Cape', country: 'ZA', lat: -34.0356, lon: 23.0488 },
        { name: 'Hermanus', state: 'Western Cape', country: 'ZA', lat: -34.4187, lon: 19.2345 },
        { name: 'Mossel Bay', state: 'Western Cape', country: 'ZA', lat: -34.1830, lon: 22.1458 },
        { name: 'Worcester', state: 'Western Cape', country: 'ZA', lat: -33.6461, lon: 19.4483 },
        { name: 'Franschhoek', state: 'Western Cape', country: 'ZA', lat: -33.9133, lon: 19.1200 },
        { name: 'Oudtshoorn', state: 'Western Cape', country: 'ZA', lat: -33.5878, lon: 22.2015 },
        { name: 'Somerset West', state: 'Western Cape', country: 'ZA', lat: -34.0849, lon: 18.8506 },
        { name: 'Ballito', state: 'KwaZulu-Natal', country: 'ZA', lat: -29.5390, lon: 31.2140 },
        { name: 'Umhlanga', state: 'KwaZulu-Natal', country: 'ZA', lat: -29.7256, lon: 31.0856 }
    ];

    const byId = id => document.getElementById(id);
    const settings = JSON.parse(byId('weatherSettings').textContent);
    const preferenceKey = `relatives.weather.${settings.userId}`;
    const dayFormat = new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
    const weekday = new Intl.DateTimeFormat('en-ZA', { weekday: 'short', timeZone: 'UTC' });
    const shortDate = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const timeFormat = new Intl.DateTimeFormat('en-ZA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });
    const STRIP_HOURS = 48;
    const compass = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const wetConditions = ['Rain', 'Drizzle', 'Thunderstorm', 'Snow'];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const searchInput = byId('locationSearch');
    const searchPopover = byId('searchPopover');
    const searchResults = byId('searchResults');
    const searchStatus = byId('searchStatus');
    const quickPlaces = byId('weatherPlaces');
    const pageStatus = byId('weatherStatus');
    const locationStatus = byId('weatherLocationStatus');
    const locationButton = byId('useCurrentLocation');
    const unitButton = byId('weatherUnits');
    const refreshButton = byId('weatherRefresh');
    const dayDialog = byId('dayDetailModal');
    const shareDialog = byId('shareModal');
    const heroTitle = byId('weatherHeroTitle');
    const heroSummary = byId('weatherHeroSummary');
    const heroRange = byId('weatherHeroRange');
    const heroLocationSource = byId('weatherHeroLocationSource');
    const daylightCard = byId('weatherDaylight');
    const chartCard = byId('hourlySection');
    const forecastCanvas = byId('forecastGraph');
    const forecastScroll = byId('forecastScroll');
    const forecastTrack = byId('forecastTrack');
    const forecastSlots = byId('forecastSlots');
    const forecastReading = byId('forecastReading');
    const rainButton = byId('showRainForecast');
    const chartModes = app.querySelectorAll('[data-metric]');
    const chartMetrics = {
        temperature: { name: 'Temperature', color: '#ab5427', fill: '#ebb78948', format: temperature, slot: degrees },
        feels_like: { name: 'Feels like', color: '#8a4a68', fill: '#d6a6be45', format: temperature, slot: degrees },
        precipitation: {
            name: 'Precipitation chance', color: '#24617f', fill: '#8fb9c9', bars: true, min: 0, max: 100,
            format: value => measure(value, '%')
        },
        wind_speed: { name: 'Wind speed', color: '#466c68', fill: '#9dbbbd50', min: 0, format: value => measure(value, ' km/h'), slot: value => measure(value) },
        uv_index: {
            name: 'UV index', color: '#a4581c', fill: '#e6b98a', bars: true, min: 0, max: 11,
            format: value => Number.isFinite(value) ? `${Math.round(value)} · ${uvLevel(value).label}` : '—',
            slot: value => Number.isFinite(value) ? String(Math.round(value)) : '—',
            colorFor: value => uvLevel(value)?.color
        },
        humidity: { name: 'Humidity', color: '#3c6f8f', fill: '#a9c7d955', min: 0, max: 100, format: value => measure(value, '%') }
    };
    const weather = window.RelativesWeather;

    let preferences = {};
    try {
        const saved = JSON.parse(localStorage.getItem(preferenceKey));
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) preferences = saved;
    } catch {}
    let location = null;
    let current = null;
    let forecast = null;
    let air = null;
    let airState = 'idle';
    let weatherRequest;
    let lastWeatherAttempt = 0;
    let locating = 0;
    let searchRequest;
    let searchTimer;
    let results = [];
    let activeResult = -1;
    let saveCityRequest = Promise.resolve();
    let forecastMetric = 'temperature';
    let displayedHours = [];
    let selectedTime = null;
    let rainTime = null;
    let openDate = null;
    const sky = weather.mountHero(byId('weatherHero'), { formatTemperature: temperature, onDaylight: renderDaylight });

    function savePreferences() {
        try {
            localStorage.setItem(preferenceKey, JSON.stringify(preferences));
        } catch {}
    }

    function validPlace(place) {
        return place && Number.isFinite(place.lat) && Math.abs(place.lat) <= 90
            && Number.isFinite(place.lon) && Math.abs(place.lon) <= 180 && typeof place.name === 'string';
    }

    function placeMatches(left, right) {
        if (!left || !right) return false;
        return Math.abs(left.lat - right.lat) < .01 && Math.abs(left.lon - right.lon) < .01;
    }

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[char]);
    }

    function tempNumber(celsius) {
        if (!Number.isFinite(celsius)) return null;
        return preferences.fahrenheit ? Math.round(celsius * 9 / 5 + 32) : Math.round(celsius);
    }

    function temperature(celsius) {
        const value = tempNumber(celsius);
        return value === null ? '—' : `${value}°${preferences.fahrenheit ? 'F' : 'C'}`;
    }

    function degrees(celsius) {
        const value = tempNumber(celsius);
        return value === null ? '—' : `${value}°`;
    }

    function measure(value, unit = '') {
        return Number.isFinite(value) ? `${value}${unit}` : '—';
    }

    function millimetres(value) {
        if (!Number.isFinite(value)) return '—';
        return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} mm`;
    }

    function hourPrecipitation(hour) {
        if (Number.isFinite(hour.precipitation_mm)) return hour.precipitation_mm;
        const total = (hour.rain_mm ?? 0) + (hour.snow_mm ?? 0);
        return Number.isFinite(total) ? Math.round(total * 10) / 10 : null;
    }

    function windDirection(degreesFrom) {
        return Number.isFinite(degreesFrom) ? compass[Math.round(degreesFrom / 22.5 + 16) % 16] : '';
    }

    function windText(speed, direction) {
        const wind = measure(speed, ' km/h');
        return wind === '—' ? wind : [wind, windDirection(direction)].filter(Boolean).join(' ');
    }

    function rainText(hour) {
        const parts = [];
        if (Number.isFinite(hour.precipitation)) parts.push(`${hour.precipitation}%`);
        const amount = hourPrecipitation(hour);
        if (amount > 0) parts.push(millimetres(amount));
        return parts.join(' · ') || '—';
    }

    function durationText(seconds) {
        if (!Number.isFinite(seconds)) return '—';
        const minutes = Math.round(seconds / 60);
        return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    }

    function uvLevel(value) {
        if (!Number.isFinite(value)) return null;
        const uv = Math.round(value);
        if (uv <= 2) return { label: 'Low', color: '#5f9a4e' };
        if (uv <= 5) return { label: 'Moderate', color: '#d3a72b' };
        if (uv <= 7) return { label: 'High', color: '#de7b2e' };
        if (uv <= 10) return { label: 'Very high', color: '#c8432f' };
        return { label: 'Extreme', color: '#81409c' };
    }

    function aqiLevel(value) {
        if (value <= 50) return { label: 'Good', color: '#5f9a4e', advice: 'Air quality is satisfactory for everyone.' };
        if (value <= 100) return { label: 'Moderate', color: '#d3a72b', advice: 'Unusually sensitive people should consider shorter outdoor exertion.' };
        if (value <= 150) return {
            label: 'Unhealthy for sensitive groups', color: '#de7b2e',
            advice: 'Children, older adults and people with heart or lung conditions should limit long outdoor exertion.'
        };
        if (value <= 200) return { label: 'Unhealthy', color: '#c8432f', advice: 'Everyone should limit long outdoor exertion. Sensitive groups should avoid it.' };
        if (value <= 300) return { label: 'Very unhealthy', color: '#81409c', advice: 'Avoid long outdoor exertion. Sensitive groups should stay indoors.' };
        return { label: 'Hazardous', color: '#7a2433', advice: 'Everyone should avoid outdoor activity.' };
    }

    function beaufort(speed) {
        const scale = [[1, 'Calm'], [6, 'Light air'], [12, 'Light breeze'], [20, 'Gentle breeze'], [29, 'Moderate breeze'],
            [39, 'Fresh breeze'], [50, 'Strong breeze'], [62, 'Near gale'], [75, 'Gale'], [89, 'Strong gale'],
            [103, 'Storm'], [118, 'Violent storm'], [Infinity, 'Hurricane force']];
        return Number.isFinite(speed) ? scale.find(([limit]) => speed < limit)[1] : '';
    }

    function localTime(timestamp, offset) {
        return Number.isFinite(timestamp) && timestamp > 0
            ? timeFormat.format((timestamp + (Number.isFinite(offset) ? offset : 0)) * 1000) : '—';
    }

    function calendarDate(date, formatter = dayFormat) {
        return formatter.format(new Date(`${date}T00:00:00Z`));
    }

    function localDate(timestamp, offset) {
        return new Date(timestamp + offset * 1000).toISOString().slice(0, 10);
    }

    function dayName(date) {
        const now = Date.now();
        const offset = forecast?.timezone ?? 0;
        if (date === localDate(now, offset)) return 'Today';
        if (date === localDate(now + 86400000, offset)) return 'Tomorrow';
        return calendarDate(date, weekday);
    }

    /** "14:00", "14:00 tomorrow" or "Thu 14:00". */
    function when(hour) {
        const name = dayName(hour.date);
        if (name === 'Today') return hour.time;
        return name === 'Tomorrow' ? `${hour.time} tomorrow` : `${name} ${hour.time}`;
    }

    function weatherIcon({ icon, condition }) {
        icon = typeof icon === 'string' ? icon : '';
        if (icon.startsWith('01')) return icon.endsWith('n') ? '🌙' : '☀️';
        if (icon.startsWith('02')) return icon.endsWith('n') ? '☁️' : '🌤️';
        if (icon.startsWith('03')) return icon.endsWith('n') ? '☁️' : '⛅';
        if (icon.startsWith('50')) return '🌫️';
        return { Clear: '☀️', Clouds: '☁️', Drizzle: '🌦️', Rain: '🌧️', Thunderstorm: '⛈️', Snow: '❄️', Fog: '🌫️', Mist: '🌫️' }[condition] ?? '';
    }

    function intervalSeconds() {
        return 3600 * Math.max(1, Number(forecast?.interval_hours) || 3);
    }

    function isNow(hour) {
        const now = Date.now() / 1000;
        return hour.timestamp <= now && now < hour.timestamp + intervalSeconds();
    }

    function isWet(hour) {
        const chance = hour.precipitation;
        if (wetConditions.includes(hour.condition)) return !Number.isFinite(chance) || chance >= 30;
        return Number.isFinite(chance) && chance >= 50;
    }

    function wetKind(hour) {
        return { Thunderstorm: 'Thunderstorms', Snow: 'Snow', Drizzle: 'Drizzle' }[hour.condition] ?? 'Rain';
    }

    function highest(items, key) {
        return items.filter(item => Number.isFinite(item[key])).reduce((top, item) => !top || item[key] > top[key] ? item : top, null);
    }

    function lowest(items, key) {
        return items.filter(item => Number.isFinite(item[key])).reduce((low, item) => !low || item[key] < low[key] ? item : low, null);
    }

    function closeSearch() {
        clearTimeout(searchTimer);
        searchRequest?.abort();
        searchPopover.hidden = true;
        searchInput.setAttribute('aria-expanded', 'false');
        searchInput.removeAttribute('aria-activedescendant');
        activeResult = -1;
    }

    function showResults(items, message = '') {
        const selected = results[activeResult];
        results = items;
        activeResult = items.findIndex(place => placeMatches(place, selected));
        searchResults.innerHTML = items.map((place, index) => `
            <li id="weatherResult${index}" role="option" aria-selected="false" data-result="${index}">
                ${escapeHTML(place.name)}
                <small>${escapeHTML([place.state, place.country].filter(Boolean).join(', '))}</small>
            </li>`).join('');
        searchStatus.textContent = message;
        searchPopover.hidden = false;
        searchInput.setAttribute('aria-expanded', 'true');
        highlightResult(activeResult);
    }

    function highlightResult(index) {
        activeResult = index;
        Array.from(searchResults.children).forEach((item, position) => {
            item.setAttribute('aria-selected', String(index === position));
        });
        if (index < 0) {
            searchInput.removeAttribute('aria-activedescendant');
            return;
        }
        searchInput.setAttribute('aria-activedescendant', searchResults.children[index].id);
    }

    function startSearch() {
        closeSearch();
        results = [];
        const query = searchInput.value.trim();
        if (query.length < 2) return;
        const normalized = query.toLowerCase();
        const matches = place => [place.name, place.alias, place.state].some(word => word?.toLowerCase().includes(normalized));
        const local = places.filter(matches).slice(0, 5);
        showResults(local, 'Searching for places…');
        const controller = new AbortController();
        searchRequest = controller;
        searchTimer = setTimeout(async () => {
            try {
                const data = await weather.request('search', { q: query }, controller.signal);
                if (controller.signal.aborted) return;
                const combined = [...local];
                for (const place of data.results.filter(validPlace)) {
                    if (!combined.some(item => placeMatches(item, place) || (
                        item.name.toLowerCase() === place.name.toLowerCase() && item.country === place.country && item.state === place.state
                    ))) {
                        combined.push(place);
                    }
                }
                showResults(combined, combined.length ? '' : 'No places found. Try a nearby city or add the country.');
            } catch (error) {
                if (controller.signal.aborted) return;
                const message = error.status === 401 ? 'Sign in again to search more places.' : 'Online search is unavailable. Try one of the local suggestions or search again.';
                showResults(local, message);
            }
        }, 250);
    }

    function chooseResult(index) {
        if (!results[index] || searchPopover.hidden) return;
        selectPlace(results[index], true);
    }

    function renderQuickPlaces() {
        const recent = Array.isArray(preferences.places) ? preferences.places.filter(validPlace) : [];
        const choices = [];
        for (const place of [location, preferences.recent, ...recent, ...places.slice(0, 4)]) {
            if (validPlace(place) && !choices.some(other => placeMatches(other, place))) choices.push(place);
        }
        const focused = quickPlaces.contains(document.activeElement) ? document.activeElement.textContent : '';
        quickPlaces.replaceChildren();
        for (const place of choices.slice(0, 6)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = placeMatches(place, location) ? locationName() : place.name;
            if (place.state || place.country) button.title = [place.state, place.country].filter(Boolean).join(', ');
            button.setAttribute('aria-pressed', String(placeMatches(place, location)));
            button.addEventListener('click', () => {
                if (!placeMatches(place, location)) selectPlace(place, true);
            });
            quickPlaces.append(button);
            if (focused === button.textContent) button.focus();
        }
        quickPlaces.hidden = false;
    }

    function rememberPlace(place) {
        preferences.recent = place;
        const recent = Array.isArray(preferences.places) ? preferences.places.filter(validPlace) : [];
        preferences.places = [place, ...recent.filter(other => !placeMatches(other, place))].slice(0, 5);
        savePreferences();
        saveCityRequest = saveCityRequest.then(async () => {
            const response = await fetch('/weather/api/api.php?action=save-city', {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': settings.csrf },
                body: JSON.stringify({ name: place.name, lat: place.lat, lon: place.lon })
            });
            if (!response.ok) throw new Error('City could not be saved.');
        }).catch(() => {
            if (preferences.recent === place && placeMatches(location, place)) {
                locationStatus.textContent = 'City saved on this device. It could not be saved to your account.';
            }
        });
    }

    function selectPlace(place, remember = false) {
        locating++;
        locationButton.disabled = false;
        locationStatus.textContent = '';
        searchInput.value = '';
        closeSearch();
        if (!location || place.lat !== location.lat || place.lon !== location.lon) {
            current = null;
            forecast = null;
            air = null;
            airState = 'idle';
            selectedTime = null;
            if (dayDialog.open) dayDialog.close();
            if (shareDialog.open) shareDialog.close();
        }
        location = { ...place };
        if (remember) rememberPlace(location);
        renderQuickPlaces();
        loadWeather();
    }

    async function useDeviceLocation(quietly = false) {
        if (locationButton.disabled) return;
        const attempt = ++locating;
        locationButton.disabled = true;
        if (!quietly) locationStatus.textContent = 'Finding your location…';
        try {
            const coordinates = await weather.getDeviceLocation();
            if (attempt === locating) selectPlace({ ...coordinates, name: 'My location', source: 'Device location', useProviderName: true });
        } catch (error) {
            if (attempt === locating && !quietly) locationStatus.textContent = `${error.message} You can also search for a city.`;
        } finally {
            if (attempt === locating) locationButton.disabled = false;
        }
    }

    function loadAir(params, signal) {
        if (!air) airState = 'loading';
        weather.request('air', params, signal).then(data => {
            if (signal.aborted) return;
            if (!Number.isFinite(data?.us_aqi)) throw new Error('Air quality is missing.');
            air = data;
            airState = 'ready';
            renderConditions();
        }).catch(() => {
            if (signal.aborted) return;
            airState = air ? 'ready' : 'failed';
            renderConditions();
        });
    }

    async function loadWeather(quiet = false) {
        weatherRequest?.abort();
        const controller = new AbortController();
        weatherRequest = controller;
        lastWeatherAttempt = Date.now();
        const params = { lat: location.lat, lon: location.lon };
        refreshButton.disabled = true;
        if (!quiet) pageStatus.textContent = `Loading weather for ${location.name}…`;
        renderWeather();

        const errors = [];
        const loadPart = async (action, parameters, apply) => {
            try {
                const data = await weather.request(action, parameters, controller.signal);
                if (controller.signal.aborted) return;
                apply(data);
                renderWeather();
            } catch (error) {
                if (!controller.signal.aborted) {
                    errors.push({ action, status: error.status });
                    if (action === 'current' && current) current = { ...current, stale: true };
                    if (action === 'forecast' && forecast) forecast = { ...forecast, stale: true };
                }
            }
        };
        loadAir(params, controller.signal);
        await Promise.all([
            loadPart('current', params, data => {
                if (!Number.isFinite(data?.temperature)) throw new Error('Current conditions are missing.');
                current = data;
            }),
            loadPart('forecast', { ...params, include: 'hourly' }, data => {
                if (!Array.isArray(data?.forecast) || !data.forecast.length || !Array.isArray(data.hourly) || !data.hourly.length) {
                    throw new Error('Forecast is missing.');
                }
                forecast = data;
            })
        ]);
        if (controller.signal.aborted) return;
        weatherRequest = null;
        refreshButton.disabled = false;
        if (errors.some(error => error.status === 401)) {
            pageStatus.textContent = 'Your session expired. Sign in again to refresh weather.';
        } else if (errors.length) {
            const failed = errors.length === 2 ? 'Weather' : errors[0].action === 'current' ? 'Current conditions' : 'The forecast';
            pageStatus.textContent = `${failed} could not be updated.${current || forecast ? ' Showing available data.' : ''} Use Refresh to try again.`;
        } else {
            pageStatus.textContent = current?.stale || forecast?.stale ? 'Showing the last available weather.' : '';
        }
        renderWeather();
        const selectedPlace = quickPlaces.querySelector('[aria-pressed="true"]');
        if (selectedPlace) selectedPlace.textContent = locationName();
    }

    function locationName() {
        if (!location) return '';
        const providerName = [current?.location_name || current?.location, forecast?.location_name]
            .find(name => name && name !== 'Unknown');
        return location.useProviderName && providerName ? providerName : location.name;
    }

    function upcomingHours(span = 24) {
        if (!forecast) return [];
        const now = Date.now() / 1000;
        const step = intervalSeconds();
        return forecast.hourly.filter(hour => hour.timestamp + step > now).slice(0, Math.ceil(span * 3600 / step));
    }

    function forecastDays() {
        if (!forecast) return [];
        const today = localDate(Date.now(), forecast.timezone ?? 0);
        return forecast.forecast.filter(day => day.date >= today);
    }

    /** Whether daily values cover whole days. The 3-hour fallback only summarises the hours left today. */
    function fullDays() {
        return Number(forecast?.interval_hours) === 1;
    }

    function todayForecast() {
        const day = forecastDays()[0];
        return day && dayName(day.date) === 'Today' ? day : null;
    }

    function renderSky() {
        const title = locationName() || 'Current weather';
        const offset = current?.timezone ?? forecast?.timezone ?? location?.offset;
        const observed = current?.dt;
        heroTitle.textContent = title;
        heroLocationSource.textContent = location?.source ?? '';
        heroLocationSource.hidden = !location?.source;
        heroSummary.textContent = observed
            ? `${current.stale ? 'Last observation' : 'Observed'} at ${localTime(observed, offset)} local time` : '';
        heroSummary.hidden = !observed;
        const today = fullDays() ? todayForecast() : null;
        heroRange.textContent = today ? `High ${degrees(today.temp_max)} · Low ${degrees(today.temp_min)}` : '';
        heroRange.hidden = !today;
        refreshButton.hidden = !location;
        sky.update({
            current,
            offset,
            message: refreshButton.disabled ? 'Loading current weather…' : 'Current weather is unavailable'
        });
    }

    function moonPhase(at = Date.now()) {
        const synodic = 29.530588853;
        const age = (((at - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % synodic + synodic) % synodic;
        const phase = age / synodic;
        const names = [[1.84566, 'New moon'], [5.53699, 'Waxing crescent'], [9.22831, 'First quarter'],
            [12.91963, 'Waxing gibbous'], [16.61096, 'Full moon'], [20.30228, 'Waning gibbous'],
            [23.99361, 'Last quarter'], [27.68493, 'Waning crescent'], [Infinity, 'New moon']];
        const fullIn = age < synodic / 2 ? synodic / 2 - age : synodic * 1.5 - age;
        return {
            phase,
            illumination: (1 - Math.cos(2 * Math.PI * phase)) / 2,
            name: names.find(([limit]) => age < limit)[1],
            nextFull: at + fullIn * 86400000
        };
    }

    function moonIcon({ phase, illumination }, southern) {
        const radius = 9;
        const terminator = Math.abs(Math.cos(2 * Math.PI * phase)) * radius;
        // Seen from the southern hemisphere the lit side is mirrored.
        const mirror = (phase > .5) !== southern;
        const lit = `M10 1A9 9 0 0 1 10 19A${terminator.toFixed(2)} 9 0 0 ${illumination > .5 ? 1 : 0} 10 1Z`;
        return `<svg class="wx-moon-icon" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="${radius}" fill="#2d3747"/>
            <path d="${lit}" fill="#f3e8cc"${mirror ? ' transform="matrix(-1 0 0 1 20 0)"' : ''}/>
        </svg>`;
    }

    function renderMoon() {
        const element = byId('moonPhase');
        if (!location) {
            element.hidden = true;
            return;
        }
        const moon = moonPhase();
        const offset = forecast?.timezone ?? current?.timezone ?? 0;
        const full = shortDate.format(new Date(moon.nextFull + offset * 1000));
        const markup = `${moonIcon(moon, location.lat < 0)}<span><strong>${moon.name}</strong>
            ${Math.round(moon.illumination * 100)}% lit · next full moon ${escapeHTML(full)}</span>`;
        if (element.dataset.markup !== markup) {
            element.innerHTML = markup;
            element.dataset.markup = markup;
        }
        element.hidden = false;
    }

    function renderDaylight(daylight) {
        daylightCard.hidden = !daylight;
        if (!daylight) return;
        const { sunrise, sunset, now, offset } = daylight;
        for (const [id, timestamp] of [['daylightSunrise', sunrise], ['daylightSunset', sunset]]) {
            const time = byId(id);
            const label = localTime(timestamp / 1000, offset);
            time.dateTime = label;
            if (time.textContent !== label) time.textContent = label;
        }
        const progress = Math.max(0, Math.min(1, (now - sunrise) / (sunset - sunrise)));
        daylightCard.style.setProperty('--wx-sun-progress', `${progress * 100}%`);
        let message = 'The sun has set for today.';
        if (now < sunset) {
            const beforeSunrise = now < sunrise;
            const remaining = Math.ceil(((beforeSunrise ? sunrise : sunset) - now) / 60000);
            const hours = Math.floor(remaining / 60);
            const minutes = remaining % 60;
            const span = [hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(' ');
            message = `${beforeSunrise ? 'Sunrise' : 'Sunset'} in ${span}`;
        }
        const length = durationText((sunset - sunrise) / 1000);
        message = `${message} · ${length} of daylight`;
        const tomorrow = forecastDays()[1];
        if (tomorrow?.sunrise && dayName(tomorrow.date) === 'Tomorrow') {
            message += ` · Tomorrow sunrise ${localTime(tomorrow.sunrise, offset)}`;
        }
        const note = byId('daylightNote');
        if (note.textContent !== message) note.textContent = message;
        renderMoon();
    }

    function tile(label, value, { note = '', visual = '', wide = false } = {}) {
        return `<article class="wx-tile${wide ? ' wx-tile-wide' : ''}">
            <h3>${label}</h3>
            <div class="wx-tile-body"><p class="wx-tile-value">${value}</p>${visual}</div>
            ${note ? `<p class="wx-tile-note">${note}</p>` : ''}
        </article>`;
    }

    function scale(position, label, gradient) {
        const at = Math.max(0, Math.min(100, position * 100));
        return `<div class="wx-scale" style="--wx-scale:${gradient}" role="img" aria-label="${escapeHTML(label)}">
            <i style="--wx-at:${at.toFixed(1)}%"></i></div>`;
    }

    function feelsNote(feels, actual, wind, humidity) {
        if (!Number.isFinite(feels) || !Number.isFinite(actual)) return '';
        const difference = feels - actual;
        if (Math.abs(difference) < 2) return 'Similar to the actual temperature.';
        if (difference < 0) return wind >= 15 ? 'Wind makes it feel cooler.' : 'Feels cooler than the actual temperature.';
        return humidity >= 60 ? 'Humidity makes it feel warmer.' : 'Feels warmer than the actual temperature.';
    }

    function uvWindow(hours) {
        const sunny = hours.filter(hour => Number.isFinite(hour.uv_index) && hour.uv_index >= 3);
        if (!sunny.length) return 'Low for the next 24 hours.';
        const first = sunny[0];
        const run = [first];
        for (const hour of hours.slice(hours.indexOf(first) + 1)) {
            if (!(hour.uv_index >= 3)) break;
            run.push(hour);
        }
        const end = run.at(-1).timestamp + intervalSeconds();
        const endLabel = localTime(end, forecast.timezone);
        const day = dayName(first.date);
        const suffix = day === 'Today' ? '' : day === 'Tomorrow' ? ' tomorrow' : ` on ${day}`;
        return `Use sun protection ${isNow(first) ? 'until' : `${first.time}–`}${isNow(first) ? ` ${endLabel}` : endLabel}${suffix}.`;
    }

    function renderConditions() {
        const hours = upcomingHours(24);
        const hour = hours[0];
        const section = byId('currentWeather');
        section.hidden = !current && !hour;
        if (section.hidden) return;
        const reading = key => Number.isFinite(current?.[key]) ? current[key] : hour?.[key];
        const today = todayForecast();
        const tiles = [];

        const actual = reading('temperature');
        const feels = reading('feels_like');
        const wind = reading('wind_speed');
        const humidity = reading('humidity');
        tiles.push(tile('Feels like', temperature(feels), { note: feelsNote(feels, actual, wind, humidity) }));

        const direction = reading('wind_direction');
        const gust = reading('wind_gust');
        const compassRose = Number.isFinite(direction) ? `<div class="wx-compass" role="img" aria-label="Wind from ${windDirection(direction)}">
            <span>N</span><span>E</span><span>S</span><span>W</span>
            <i style="--wx-dir:${(direction + 180) % 360}deg"></i></div>` : '';
        const windNote = [Number.isFinite(direction) ? `From ${windDirection(direction)}` : '', beaufort(wind)].filter(Boolean).join(' · ');
        tiles.push(tile('Wind', measure(wind, '<small> km/h</small>'), {
            visual: compassRose,
            note: [windNote, Number.isFinite(gust) ? `Gusts ${gust} km/h` : ''].filter(Boolean).join('<br>')
        }));

        if (Number.isFinite(hour?.uv_index)) {
            const level = uvLevel(hour.uv_index);
            const peak = highest(hours.filter(item => item.date === hour.date), 'uv_index');
            const peakNote = peak && peak.uv_index >= 3 && !isNow(peak)
                ? ` Peak ${Math.round(peak.uv_index)} around ${peak.time}.` : '';
            tiles.push(tile('UV index', `${Math.round(hour.uv_index)}<small> ${level.label}</small>`, {
                visual: scale(hour.uv_index / 11, `UV index ${Math.round(hour.uv_index)}, ${level.label}`,
                    'linear-gradient(90deg,#5f9a4e,#d3a72b 30%,#de7b2e 55%,#c8432f 75%,#81409c)'),
                note: escapeHTML(uvWindow(hours) + peakNote)
            }));
        }

        if (air) {
            const level = aqiLevel(air.us_aqi);
            const pollutants = [['PM2.5', air.pm2_5], ['PM10', air.pm10], ['O₃', air.ozone], ['NO₂', air.nitrogen_dioxide], ['SO₂', air.sulphur_dioxide]]
                .filter(([, value]) => Number.isFinite(value)).map(([name, value]) => `${name} ${value}`).join(' · ');
            const later = air.peak && air.peak.us_aqi > air.us_aqi + 25
                ? ` Rising to ${air.peak.us_aqi} around ${localTime(air.peak.timestamp, air.timezone)}.` : '';
            tiles.push(tile('Air quality', `${air.us_aqi}<small> ${level.label}</small>`, {
                wide: true,
                visual: scale(Math.min(air.us_aqi, 300) / 300, `US AQI ${air.us_aqi}, ${level.label}`,
                    'linear-gradient(90deg,#5f9a4e,#d3a72b 25%,#de7b2e 42%,#c8432f 58%,#81409c 80%,#7a2433)'),
                note: `${escapeHTML(level.advice + later)}<br><span class="wx-fine">US AQI · ${pollutants} µg/m³ · Modelled estimate, not a local sensor${air.stale ? ' · last available reading' : ''}</span>`
            }));
        } else if (airState === 'loading') {
            tiles.push(tile('Air quality', '<span class="wx-tile-loading">Loading…</span>', { wide: true }));
        }

        const dew = hour?.dew_point;
        const comfort = !Number.isFinite(dew) ? '' : dew < 10 ? 'Dry' : dew < 16 ? 'Comfortable' : dew < 20 ? 'Humid' : dew < 24 ? 'Muggy' : 'Oppressive';
        tiles.push(tile('Humidity', measure(humidity, '%'), {
            note: Number.isFinite(dew) ? `Dew point ${temperature(dew)} · ${comfort}` : ''
        }));

        const nextWet = hours.find(isWet);
        const lastHour = Number.isFinite(current?.rain_mm) && current.rain_mm > 0 ? `${millimetres(current.rain_mm)} in the last hour.` : '';
        const nextNote = nextWet ? `${wetKind(nextWet)} ${isNow(nextWet) ? 'now' : `from ${when(nextWet)}`}${Number.isFinite(nextWet.precipitation) ? ` (${nextWet.precipitation}%)` : ''}.`
            : 'None expected in the next 24 hours.';
        const wholeDay = today && fullDays() && Number.isFinite(today.precipitation_mm);
        const rainTotal = wholeDay ? today.precipitation_mm
            : Math.round(hours.reduce((sum, item) => sum + (hourPrecipitation(item) ?? 0), 0) * 10) / 10;
        if (hours.length) {
            tiles.push(tile('Rainfall', millimetres(rainTotal).replace(' mm', '<small> mm</small>'), {
                note: escapeHTML([wholeDay ? 'Expected today.' : 'Expected in the next 24 hours.', lastHour, nextNote].filter(Boolean).join(' '))
            }));
        }

        const pressure = reading('pressure');
        const later = hours.find(item => item.timestamp >= (hour?.timestamp ?? 0) + 3 * 3600);
        const change = Number.isFinite(later?.pressure) && Number.isFinite(hour?.pressure) ? later.pressure - hour.pressure : null;
        const trend = change === null ? '' : change >= 1.5 ? 'Rising over the next 3 hours.' : change <= -1.5 ? 'Falling over the next 3 hours.' : 'Steady over the next 3 hours.';
        tiles.push(tile('Pressure', measure(pressure, '<small> hPa</small>'), { note: trend }));

        const visibility = reading('visibility');
        const clarity = !Number.isFinite(visibility) ? '' : visibility >= 10 ? 'Clear view.' : visibility >= 5 ? 'Good.'
            : visibility >= 2 ? 'Moderate. Haze or rain is reducing it.' : visibility >= 1 ? 'Poor.' : 'Very poor. Fog is likely.';
        tiles.push(tile('Visibility', measure(visibility, '<small> km</small>'), { note: clarity }));

        const clouds = reading('clouds');
        const sky = !Number.isFinite(clouds) ? '' : clouds < 10 ? 'Clear sky.' : clouds < 30 ? 'Mostly clear.'
            : clouds < 60 ? 'Partly cloudy.' : clouds < 90 ? 'Mostly cloudy.' : 'Overcast.';
        tiles.push(tile('Cloud cover', measure(clouds, '%'), { note: sky }));

        const markup = tiles.join('');
        const container = byId('currentMetrics');
        if (container.dataset.markup !== markup) {
            container.innerHTML = markup;
            container.dataset.markup = markup;
        }
        byId('currentNote').textContent = current
            ? `${current.stale ? 'Last observation' : 'Observed'} at ${localTime(current.dt, current.timezone)} · forecast for the current hour fills gaps`
            : 'From the forecast for the current hour';
    }

    function renderRainOutlook(hours) {
        const card = byId('weatherPlan');
        card.hidden = !hours.length;
        rainTime = null;
        if (!hours.length) return;

        const snow = hours.some(hour => hour.condition === 'Snow' || hour.snow_mm > 0);
        const kind = snow ? 'Precipitation' : 'Rain';
        byId('rainHeading').textContent = `${kind} outlook`;
        byId('precipitationMetric').textContent = snow ? 'Precip.' : 'Rain';

        const peak = highest(hours, 'precipitation');
        const total = hours.reduce((sum, hour) => sum + (hourPrecipitation(hour) ?? 0), 0);
        const wetIndex = hours.findIndex(isWet);
        const firstStorm = hours.find(hour => hour.condition === 'Thunderstorm');
        let reading = `${kind} chance unavailable`;
        let note = 'Check the hourly forecast for conditions.';
        let slot = peak;
        if (wetIndex >= 0) {
            const start = hours[wetIndex];
            const dryIndex = hours.findIndex((hour, index) => index > wetIndex && !isWet(hour));
            slot = start;
            reading = isNow(start)
                ? `${wetKind(start)} now${dryIndex > 0 ? ` · easing around ${when(hours[dryIndex])}` : ''}`
                : `${wetKind(start)} ${start.precipitation >= 60 ? 'likely' : 'possible'} · ${when(start)}`;
            note = [Number.isFinite(start.precipitation) ? `${start.precipitation}% chance at that time` : start.description,
                total >= .1 ? `about ${millimetres(total)} in the next 24 hours` : ''].filter(Boolean).join(' · ');
        } else if (peak) {
            reading = peak.precipitation < 20 && total < .1 ? 'Dry for the next 24 hours' : `Up to ${peak.precipitation}% ${kind.toLowerCase()} chance`;
            note = peak.precipitation > 0 ? `Highest around ${when(peak)}` : 'No rain expected over the next 24 hours';
        }
        if (firstStorm) note = `${note} · Thunderstorms possible ${when(firstStorm)}`;
        byId('rainReading').textContent = reading;
        byId('rainNote').textContent = note;
        rainTime = slot?.timestamp ?? null;
        rainButton.hidden = rainTime === null;
    }

    function hourlyBrief(hours) {
        if (!hours.length) return '';
        const sentences = [];
        const now = hours[0];
        const wetIndex = hours.findIndex(isWet);
        if (isWet(now)) {
            const dryIndex = hours.findIndex((hour, index) => index > 0 && !isWet(hour));
            sentences.push(dryIndex > 0 ? `${wetKind(now)} easing around ${when(hours[dryIndex])}.` : `${wetKind(now)} on and off for the next 24 hours.`);
        } else if (wetIndex > 0) {
            const start = hours[wetIndex];
            sentences.push(`${wetKind(start)} ${start.precipitation >= 60 ? 'likely' : 'possible'} from ${when(start)}.`);
        } else {
            const cover = hours.slice(0, 12).map(hour => hour.clouds).filter(Number.isFinite);
            const average = cover.length ? cover.reduce((sum, value) => sum + value, 0) / cover.length : null;
            sentences.push(average === null ? 'Dry for the next 24 hours.' : average < 30 ? 'Mostly clear and dry for the next 24 hours.'
                : average < 70 ? 'Partly cloudy and dry for the next 24 hours.' : 'Cloudy but dry for the next 24 hours.');
        }
        const high = highest(hours, 'temperature');
        const low = lowest(hours, 'temperature');
        if (high && low && high.temperature !== low.temperature) {
            if (high !== now && (low === now || high.timestamp < low.timestamp)) {
                sentences.push(`Warming to ${degrees(high.temperature)} by ${when(high)}${low.timestamp > high.timestamp
                    ? `, then down to ${degrees(low.temperature)} around ${when(low)}` : ''}.`);
            } else if (low !== now) {
                sentences.push(`Cooling to ${degrees(low.temperature)} around ${when(low)}${high.timestamp > low.timestamp
                    ? `, then up to ${degrees(high.temperature)} by ${when(high)}` : ''}.`);
            }
        }
        const gust = highest(hours, 'wind_gust');
        if (gust && gust.wind_gust >= 50) sentences.push(`Gusts up to ${gust.wind_gust} km/h around ${when(gust)}.`);
        return sentences.join(' ');
    }

    function forecastAlerts() {
        const hours = upcomingHours(STRIP_HOURS);
        if (!hours.length) return [];
        const alerts = [];
        const storm = hours.find(hour => hour.condition === 'Thunderstorm' && (!Number.isFinite(hour.precipitation) || hour.precipitation >= 30));
        if (storm) {
            alerts.push({ icon: '⛈️', level: 'warning', title: 'Thunderstorms possible', time: storm.timestamp,
                detail: `${when(storm)}${Number.isFinite(storm.precipitation) ? ` · ${storm.precipitation}% chance` : ''}` });
        }
        const totals = new Map();
        for (const hour of hours) totals.set(hour.date, (totals.get(hour.date) ?? 0) + (hourPrecipitation(hour) ?? 0));
        const wetDate = [...totals].find(([, total]) => total >= 20);
        if (wetDate) {
            alerts.push({ icon: '🌧️', level: wetDate[1] >= 50 ? 'severe' : 'warning', title: 'Heavy rain', date: wetDate[0],
                detail: `${dayName(wetDate[0])} · about ${millimetres(wetDate[1])}` });
        }
        const gust = highest(hours, 'wind_gust');
        if (gust && gust.wind_gust >= 60) {
            alerts.push({ icon: '💨', level: gust.wind_gust >= 80 ? 'severe' : 'warning', title: 'Strong wind gusts', time: gust.timestamp,
                detail: `Up to ${gust.wind_gust} km/h · ${when(gust)}` });
        }
        const hot = highest(hours, 'temperature');
        if (hot && hot.temperature >= 35) {
            alerts.push({ icon: '🌡️', level: hot.temperature >= 40 ? 'severe' : 'warning', title: 'Very hot', time: hot.timestamp,
                detail: `Up to ${temperature(hot.temperature)} · ${when(hot)}` });
        }
        const cold = lowest(hours, 'temperature');
        if (cold && cold.temperature <= 1) {
            alerts.push({ icon: '❄️', level: cold.temperature <= -3 ? 'severe' : 'warning', title: 'Frost possible', time: cold.timestamp,
                detail: `Down to ${temperature(cold.temperature)} · ${when(cold)}` });
        }
        const fog = hours.slice(0, 24).find(hour => hour.condition === 'Fog' || (Number.isFinite(hour.visibility) && hour.visibility < 1));
        if (fog) alerts.push({ icon: '🌫️', level: 'info', title: 'Fog possible', time: fog.timestamp, detail: `${when(fog)} · visibility under 1 km` });
        return alerts;
    }

    function renderAlerts() {
        const alerts = forecastAlerts();
        const section = byId('weatherAlerts');
        section.hidden = !alerts.length;
        const markup = alerts.map(alert => `<li><button type="button" class="wx-alert" data-level="${alert.level}"
                ${alert.time ? `data-time="${alert.time}"` : `data-date="${escapeHTML(alert.date)}"`}>
            <span class="wx-alert-icon" aria-hidden="true">${alert.icon}</span>
            <span><strong>${escapeHTML(alert.title)}</strong><span>${escapeHTML(alert.detail)}</span></span>
            <span class="wx-alert-arrow" aria-hidden="true">›</span>
        </button></li>`).join('');
        const list = byId('alertList');
        if (list.dataset.markup !== markup) {
            list.innerHTML = markup;
            list.dataset.markup = markup;
        }
    }

    function prepareCanvas(canvas) {
        const { width, height } = canvas.getBoundingClientRect();
        const context = canvas.getContext('2d');
        if (!width || !height || !context) return null;
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, width, height);
        return { context, width, height };
    }

    function isNight(hour) {
        return typeof hour.is_day === 'boolean' ? !hour.is_day : String(hour.icon ?? '').endsWith('n');
    }

    function paintColumns(context, hours, column, top, bottom, offsetX = 0) {
        context.fillStyle = '#1e2f4410';
        hours.forEach((hour, index) => {
            if (isNight(hour)) context.fillRect(offsetX + index * column, top, column, bottom - top);
        });
        context.strokeStyle = '#b9b2a6';
        context.lineWidth = 1;
        hours.forEach((hour, index) => {
            if (!index || hour.date === hours[index - 1].date) return;
            const x = Math.round(offsetX + index * column) + .5;
            context.beginPath();
            context.moveTo(x, top);
            context.lineTo(x, bottom);
            context.stroke();
        });
    }

    function drawLine(context, points, color, fill, bottom) {
        const runs = [[]];
        for (const point of points) {
            if (point) runs.at(-1).push(point);
            else if (runs.at(-1).length) runs.push([]);
        }
        for (const run of runs.filter(items => items.length)) {
            context.beginPath();
            run.forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
            context.strokeStyle = color;
            context.lineWidth = 2.5;
            context.lineJoin = 'round';
            context.stroke();
            if (!fill) continue;
            context.lineTo(run.at(-1).x, bottom);
            context.lineTo(run[0].x, bottom);
            context.closePath();
            context.fillStyle = fill;
            context.fill();
        }
    }

    function drawForecast() {
        if (!displayedHours.length || forecastCanvas.hidden) return;
        const surface = prepareCanvas(forecastCanvas);
        if (!surface) return;
        const { context, width, height } = surface;
        const metric = chartMetrics[forecastMetric];
        const values = displayedHours.map(hour => hour[forecastMetric]);
        const known = values.filter(Number.isFinite);
        if (!known.length) return;
        let min = metric.min ?? Math.min(...known);
        let max = Math.max(metric.max ?? -Infinity, ...known);
        if (metric.min === undefined) {
            const padding = Math.max(2, (max - min) * .18);
            min -= padding;
            max += padding;
        } else if (metric.max === undefined) {
            max = Math.max(min + 10, max * 1.15);
        }
        const top = 12;
        const bottom = height - 6;
        const column = width / values.length;
        paintColumns(context, displayedHours, column, 0, height);

        context.strokeStyle = '#d8ddd9';
        context.setLineDash([3, 4]);
        for (const ratio of [0, .5, 1]) {
            const y = Math.round(bottom - ratio * (bottom - top)) + .5;
            context.beginPath();
            context.moveTo(0, y);
            context.lineTo(width, y);
            context.stroke();
        }
        context.setLineDash([]);

        const points = values.map((value, index) => Number.isFinite(value) ? {
            x: (index + .5) * column,
            y: bottom - Math.max(0, Math.min(1, (value - min) / (max - min))) * (bottom - top),
            value,
            selected: displayedHours[index].timestamp === selectedTime
        } : null);

        if (metric.bars) {
            const barWidth = Math.min(24, column * .55);
            for (const point of points.filter(Boolean)) {
                const tint = metric.colorFor?.(point.value);
                context.globalAlpha = point.selected ? 1 : tint ? .6 : 1;
                context.fillStyle = tint ?? (point.selected ? metric.color : metric.fill);
                const barHeight = Math.max(point.value > 0 ? 2 : 0, bottom - point.y);
                context.beginPath();
                context.roundRect?.(point.x - barWidth / 2, bottom - barHeight, barWidth, barHeight, [4, 4, 0, 0]);
                if (!context.roundRect) context.rect(point.x - barWidth / 2, bottom - barHeight, barWidth, barHeight);
                context.fill();
            }
            context.globalAlpha = 1;
            return;
        }

        drawLine(context, points, metric.color, metric.fill, bottom);
        for (const point of points.filter(Boolean)) {
            context.beginPath();
            context.arc(point.x, point.y, point.selected ? 5.5 : 3, 0, Math.PI * 2);
            context.fillStyle = point.selected ? '#fffdf8' : metric.color;
            context.fill();
            if (point.selected) {
                context.lineWidth = 3;
                context.strokeStyle = metric.color;
                context.stroke();
            }
        }
    }

    function hourDetails(hour) {
        return [
            ['Feels like', temperature(hour.feels_like)],
            ['Rain', rainText(hour)],
            ['Wind', windText(hour.wind_speed, hour.wind_direction)],
            ['Gusts', measure(hour.wind_gust, ' km/h')],
            ['Humidity', measure(hour.humidity, '%')],
            ['UV', Number.isFinite(hour.uv_index) ? `${Math.round(hour.uv_index)} ${uvLevel(hour.uv_index).label}` : '—'],
            ['Cloud', measure(hour.clouds, '%')],
            ['Visibility', measure(hour.visibility, ' km')],
            ['Dew point', temperature(hour.dew_point)],
            ['Pressure', measure(hour.pressure, ' hPa')]
        ].filter(([, value]) => value !== '—');
    }

    function paintForecastSelection() {
        const selected = displayedHours.find(hour => hour.timestamp === selectedTime);
        if (!selected) return;
        for (const button of forecastSlots.children) {
            button.setAttribute('aria-pressed', String(Number(button.dataset.time) === selectedTime));
        }
        const label = `${dayName(selected.date)} · ${isNow(selected) ? `Now (${selected.time})` : selected.time}`;
        const markup = `<div class="wx-reading-head">
                <time datetime="${new Date(selected.timestamp * 1000).toISOString()}">${escapeHTML(label)}</time>
                <span class="wx-reading-icon" aria-hidden="true">${weatherIcon(selected)}</span>
                <strong>${temperature(selected.temperature)}</strong>
                <span>${escapeHTML(selected.description)}</span>
            </div>
            <dl class="wx-reading-list">${hourDetails(selected).map(([name, value]) =>
                `<div><dt>${name}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`;
        if (forecastReading.dataset.markup !== markup) {
            forecastReading.innerHTML = markup;
            forecastReading.dataset.markup = markup;
        }
        drawForecast();
    }

    /** Second line under each slot value, kept the same height in every slot so values line up. */
    function slotExtra(hour) {
        if (forecastMetric === 'precipitation') {
            const amount = hourPrecipitation(hour);
            return `<small class="wx-slot-extra">${amount > 0 ? millimetres(amount) : ''}</small>`;
        }
        if (forecastMetric === 'wind_speed') {
            return `<small class="wx-slot-extra">${Number.isFinite(hour.wind_direction)
                ? `<i class="wx-wind-arrow" style="--wx-dir:${(hour.wind_direction + 180) % 360}deg" aria-hidden="true"></i>` : ''}</small>`;
        }
        return '';
    }

    function renderForecastChart(hours) {
        chartCard.hidden = !hours.length;
        displayedHours = hours;
        if (!hours.length) return;
        for (const button of chartModes) {
            const key = button.dataset.metric;
            button.hidden = key !== 'temperature' && !hours.some(hour => Number.isFinite(hour[key]));
        }
        if (app.querySelector(`[data-metric="${forecastMetric}"]`)?.hidden) forecastMetric = 'temperature';
        if (!hours.some(hour => hour.timestamp === selectedTime)) selectedTime = hours[0].timestamp;
        const focusTime = Number(document.activeElement?.closest('#forecastSlots button')?.dataset.time);
        const metric = chartMetrics[forecastMetric];
        const hourly = Number(forecast?.interval_hours) === 1;
        byId('hourlyNote').textContent = hourly
            ? `Next ${hours.length} hours · every hour · local time`
            : 'Next 48 hours · 3-hour steps · hourly detail is unavailable right now';
        const brief = hourlyBrief(upcomingHours(24));
        byId('hourlyBrief').textContent = brief;
        byId('hourlyBrief').hidden = !brief;
        forecastCanvas.hidden = !hours.some(hour => Number.isFinite(hour[forecastMetric]));
        forecastTrack.style.setProperty('--wx-slots', hours.length);
        for (const button of chartModes) button.setAttribute('aria-pressed', String(forecastMetric === button.dataset.metric));
        const markup = hours.map((hour, index) => {
            const newDay = index > 0 && hour.date !== hours[index - 1].date;
            const time = index === 0 && isNow(hour) ? 'Now' : hour.time;
            const value = (metric.slot ?? metric.format)(hour[forecastMetric]);
            const label = `${dayName(hour.date)} ${hour.time}, ${hour.description}, ${metric.name} ${value === '—' ? 'unavailable' : metric.format(hour[forecastMetric])}`;
            return `<button type="button" data-time="${hour.timestamp}"${newDay ? ' class="is-new-day"' : ''} aria-label="${escapeHTML(label)}">
                ${newDay ? `<span class="wx-slot-day">${escapeHTML(calendarDate(hour.date, weekday))}</span>` : ''}
                <span class="wx-slot-icon" aria-hidden="true">${weatherIcon(hour)}</span>
                <strong>${escapeHTML(value)}</strong>${slotExtra(hour)}
                <span class="wx-slot-time">${time}</span>
            </button>`;
        }).join('');
        if (forecastSlots.dataset.markup !== markup) {
            forecastSlots.innerHTML = markup;
            forecastSlots.dataset.markup = markup;
        }
        paintForecastSelection();
        if (focusTime) forecastSlots.querySelector(`[data-time="${focusTime}"]`)?.focus({ preventScroll: true });
    }

    function showHourInChart(timestamp, metric) {
        if (!displayedHours.some(hour => hour.timestamp === timestamp)) return;
        selectedTime = timestamp;
        if (metric) forecastMetric = metric;
        renderForecastChart(displayedHours);
        const button = forecastSlots.querySelector(`[data-time="${timestamp}"]`);
        if (!button) return;
        const behavior = reducedMotion.matches ? 'auto' : 'smooth';
        chartCard.scrollIntoView({ block: 'nearest', behavior });
        forecastScroll.scrollTo({ left: button.offsetLeft - forecastScroll.clientWidth / 2 + button.offsetWidth / 2, behavior });
        button.focus({ preventScroll: true });
    }

    function renderDaily() {
        const days = forecastDays();
        byId('dailySection').hidden = !days.length;
        if (!days.length) return;
        byId('dailyHeading').textContent = `${days.length}-day forecast`;

        const low = Math.min(...days.map(day => day.temp_min).filter(Number.isFinite));
        const high = Math.max(...days.map(day => day.temp_max).filter(Number.isFinite));
        const range = Math.max(1, high - low);
        const list = byId('weeklyForecast');
        const focusDate = document.activeElement?.closest('#weeklyForecast [data-date]')?.dataset.date;
        const markup = days.map(day => {
            const lowLabel = degrees(day.temp_min);
            const highLabel = degrees(day.temp_max);
            const name = dayName(day.date);
            const nowTemperature = name === 'Today' && Number.isFinite(current?.temperature) ? current.temperature : null;
            const bar = Number.isFinite(low) && Number.isFinite(high) && Number.isFinite(day.temp_min) && Number.isFinite(day.temp_max)
                ? `<i style="--wx-range-start:${(day.temp_min - low) / range * 100}%;--wx-range-length:${(day.temp_max - day.temp_min) / range * 100}%"></i>`
                    + (nowTemperature === null ? '' : `<b style="--wx-now:${Math.max(0, Math.min(1, (nowTemperature - low) / range)) * 100}%"></b>`)
                : '';
            const chance = Number.isFinite(day.precipitation) ? `${day.precipitation}%` : '—';
            const amount = Number.isFinite(day.precipitation_mm) && day.precipitation_mm >= .5 ? ` · ${millimetres(day.precipitation_mm)}` : '';
            const extra = [Number.isFinite(day.wind_max) ? `Wind ${day.wind_max} km/h` : '',
                Number.isFinite(day.uv_index_max) ? `UV ${Math.round(day.uv_index_max)}` : ''].filter(Boolean).join(' · ');
            return `<button type="button" class="wx-day${(day.precipitation ?? 0) < 20 ? ' is-dry' : ''}" data-date="${escapeHTML(day.date)}" aria-haspopup="dialog">
                <span class="wx-day-name"><strong>${escapeHTML(name)}</strong><span class="wx-day-date">${name === 'Today' && !fullDays() ? 'Rest of day' : escapeHTML(calendarDate(day.date, shortDate))}</span></span>
                <span class="wx-day-conditions"><span class="wx-day-icon" aria-hidden="true">${weatherIcon(day)}</span><span>${escapeHTML(day.description)}</span></span>
                <span class="wx-day-chance" aria-label="Precipitation chance ${chance}${escapeHTML(amount)}"><span aria-hidden="true">💧</span>${chance}${escapeHTML(amount)}</span>
                ${extra ? `<span class="wx-day-extra">${escapeHTML(extra)}</span>` : ''}
                <span class="wx-day-range" role="img" aria-label="Low ${escapeHTML(temperature(day.temp_min))}, high ${escapeHTML(temperature(day.temp_max))}">
                    <span>${lowLabel}</span><span class="wx-range-track">${bar}</span><span>${highLabel}</span>
                </span>
                <span class="wx-day-arrow" aria-hidden="true">›</span>
            </button>`;
        }).join('');
        if (list.dataset.markup !== markup) {
            list.innerHTML = markup;
            list.dataset.markup = markup;
        }
        if (focusDate) Array.from(list.children).find(button => button.dataset.date === focusDate)?.focus({ preventScroll: true });
    }

    function renderSource() {
        const source = byId('weatherSource');
        source.hidden = !current && !forecast;
        const markup = forecast?.provider === 'open-meteo'
            ? 'Hourly and daily forecast and UV by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0). '
                + 'Air quality from the Copernicus Atmosphere Monitoring Service via Open-Meteo. Current conditions from OpenWeather.'
            : 'Forecast and observations from OpenWeather.';
        if (source.dataset.markup !== markup) {
            source.innerHTML = markup;
            source.dataset.markup = markup;
        }
    }

    function renderWeather() {
        renderSky();
        byId('weatherShare').hidden = !current && !forecast;
        renderSource();
        renderAlerts();
        renderRainOutlook(upcomingHours(24));
        renderForecastChart(upcomingHours(STRIP_HOURS));
        renderDaily();
        renderConditions();
        if (dayDialog.open && openDate) openDay(openDate, true);
    }

    function dayHours(date) {
        const step = intervalSeconds();
        const now = Date.now() / 1000;
        return forecast.hourly.filter(hour => hour.date === date && hour.timestamp + step > now);
    }

    /** The wettest spells of a day, e.g. "Rain most likely 10:00–14:00 and 18:00–midnight." */
    function wetSpell(hours) {
        const step = intervalSeconds();
        const runs = [];
        for (const hour of hours) {
            if (!isWet(hour)) continue;
            const run = runs.at(-1);
            // A single dry step between wet ones still counts as the same spell.
            if (run && hour.timestamp - run.at(-1).timestamp <= step * 2) run.push(hour);
            else runs.push([hour]);
        }
        if (!runs.length) return '';
        const wet = runs.flat();
        const kind = wet.some(hour => hour.condition === 'Thunderstorm') ? 'Thunderstorms' : wetKind(wet[0]);
        const spans = [...runs].sort((left, right) => right.length - left.length).slice(0, 2)
            .sort((left, right) => left[0].timestamp - right[0].timestamp)
            .map(run => {
                const end = localTime(run.at(-1).timestamp + step, forecast.timezone);
                if (run.length === 1 && step === 3600) return `around ${run[0].time === '00:00' ? 'midnight' : run[0].time}`;
                return `${run[0].time}–${end === '00:00' ? 'midnight' : end}`;
            });
        return `${kind} most likely ${spans.join(' and ')}.`;
    }

    function daySummary(day, hours) {
        const parts = [`${day.description}. High ${temperature(day.temp_max)}, low ${temperature(day.temp_min)}.`];
        if (Number.isFinite(day.precipitation) && day.precipitation >= 20) {
            const amount = Number.isFinite(day.precipitation_mm) && day.precipitation_mm >= .1 ? `, about ${millimetres(day.precipitation_mm)}` : '';
            parts.push(`${day.precipitation}% chance of rain${amount}.`);
        }
        const spell = wetSpell(hours);
        if (spell) parts.push(spell);
        if (Number.isFinite(day.wind_gust_max) && day.wind_gust_max >= 40) parts.push(`Gusts up to ${day.wind_gust_max} km/h.`);
        else if (Number.isFinite(day.wind_max) && day.wind_max >= 25) parts.push(`Wind up to ${day.wind_max} km/h.`);
        if (Number.isFinite(day.uv_index_max) && day.uv_index_max >= 8) parts.push(`${uvLevel(day.uv_index_max).label} UV around midday.`);
        return parts.join(' ');
    }

    function dayStats(day) {
        const offset = forecast.timezone;
        const humidity = Number.isFinite(day.humidity_min) && Number.isFinite(day.humidity_max)
            ? `${day.humidity_min}–${day.humidity_max}%` : measure(day.humidity, '%');
        const rain = [Number.isFinite(day.precipitation) ? `${day.precipitation}%` : '',
            Number.isFinite(day.precipitation_mm) ? millimetres(day.precipitation_mm) : '',
            day.precipitation_hours > 0 ? `${day.precipitation_hours} h` : ''].filter(Boolean).join(' · ') || '—';
        const stats = [
            ['High / low', `${temperature(day.temp_max)} / ${temperature(day.temp_min)}`],
            ['Feels like', Number.isFinite(day.feels_max) ? `${temperature(day.feels_max)} / ${temperature(day.feels_min)}` : '—'],
            ['Rain', rain],
            ['Wind', windText(day.wind_max, day.wind_direction)],
            ['Gusts', measure(day.wind_gust_max, ' km/h')],
            ['UV index', Number.isFinite(day.uv_index_max) ? `${Math.round(day.uv_index_max)} · ${uvLevel(day.uv_index_max).label}` : '—'],
            ['Humidity', humidity],
            ['Sunrise', day.sunrise ? localTime(day.sunrise, offset) : '—'],
            ['Sunset', day.sunset ? localTime(day.sunset, offset) : '—'],
            ['Daylight', durationText(day.daylight_seconds)],
            ['Sunshine', durationText(day.sunshine_seconds)],
            ['Pressure', measure(day.pressure, ' hPa')]
        ].filter(([, value]) => value !== '—');
        return `<dl class="wx-day-stats">${stats.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`;
    }

    function hourTable(day, hours) {
        const rows = hours.map(hour => `<tr${isNow(hour) ? ' class="is-now"' : ''}>
            <th scope="row">${isNow(hour) ? 'Now' : escapeHTML(hour.time)}</th>
            <td class="wx-table-conditions"><span aria-hidden="true">${weatherIcon(hour)}</span> ${escapeHTML(hour.description)}</td>
            <td class="wx-table-temp">${degrees(hour.temperature)}</td>
            <td>${degrees(hour.feels_like)}</td>
            <td>${escapeHTML(rainText(hour))}</td>
            <td><span class="wx-table-wind">${Number.isFinite(hour.wind_direction)
                ? `<i class="wx-wind-arrow" style="--wx-dir:${(hour.wind_direction + 180) % 360}deg" aria-hidden="true"></i>` : ''}${escapeHTML(windText(hour.wind_speed, hour.wind_direction))}</span></td>
            <td>${measure(hour.wind_gust)}</td>
            <td>${measure(hour.humidity, '%')}</td>
            <td>${Number.isFinite(hour.uv_index) ? Math.round(hour.uv_index) : '—'}</td>
            <td>${measure(hour.clouds, '%')}</td>
        </tr>`).join('');
        return `<div class="wx-table-scroll" tabindex="0" role="region" aria-label="Hour-by-hour table">
            <table class="wx-hour-table">
                <caption class="wx-sr-only">Hour-by-hour forecast for ${escapeHTML(calendarDate(day.date))}</caption>
                <thead><tr><th scope="col">Time</th><th scope="col">Conditions</th><th scope="col">Temp</th><th scope="col">Feels</th>
                    <th scope="col">Rain</th><th scope="col">Wind</th><th scope="col">Gusts <span class="wx-unit-label">km/h</span></th>
                    <th scope="col">Humidity</th><th scope="col">UV</th><th scope="col">Cloud</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>`;
    }

    function drawDayChart(canvas, hours) {
        if (!canvas || !hours.length) return;
        const surface = prepareCanvas(canvas);
        if (!surface) return;
        const { context, width, height } = surface;
        const font = getComputedStyle(canvas).fontFamily || 'sans-serif';
        const labelBand = 18;
        const rainBand = 30;
        const top = 22;
        const inset = 14;
        const lineBottom = height - labelBand - rainBand - 8;
        const rainBottom = height - labelBand;
        const column = (width - inset * 2) / hours.length;
        paintColumns(context, hours, column, 0, rainBottom, inset);

        const temps = hours.map(hour => hour.temperature).filter(Number.isFinite);
        if (!temps.length) return;
        const min = Math.min(...temps) - 1;
        const max = Math.max(...temps) + 1;
        const points = hours.map((hour, index) => Number.isFinite(hour.temperature) ? {
            x: inset + (index + .5) * column,
            y: lineBottom - (hour.temperature - min) / (max - min) * (lineBottom - top),
            hour
        } : null);

        const barWidth = Math.min(18, column * .6);
        context.fillStyle = '#8fb9c9';
        for (const [index, hour] of hours.entries()) {
            if (!(hour.precipitation > 0)) continue;
            const barHeight = Math.max(2, hour.precipitation / 100 * rainBand);
            context.fillRect(inset + (index + .5) * column - barWidth / 2, rainBottom - barHeight, barWidth, barHeight);
        }
        drawLine(context, points, '#ab5427', '#ebb78940', lineBottom + 4);

        const everyHour = Number(forecast.interval_hours) !== 1 || hours.length <= 8;
        const labelled = point => everyHour || Number(point.hour.time.slice(0, 2)) % 3 === 0;
        context.textAlign = 'center';
        for (const point of points.filter(Boolean)) {
            if (!labelled(point)) continue;
            context.fillStyle = '#ab5427';
            context.beginPath();
            context.arc(point.x, point.y, 3, 0, Math.PI * 2);
            context.fill();
            context.font = `700 11px ${font}`;
            context.fillStyle = '#203043';
            context.fillText(degrees(point.hour.temperature), point.x, point.y - 8);
            context.font = `600 10px ${font}`;
            context.fillStyle = '#536174';
            context.fillText(isNow(point.hour) ? 'Now' : point.hour.time, point.x, height - 5);
        }
    }

    const dayChartObserver = new ResizeObserver(entries => {
        for (const entry of entries) {
            if (dayDialog.open && openDate) drawDayChart(entry.target, dayHours(openDate));
        }
    });

    function openDay(date, refresh = false) {
        const days = forecastDays();
        const index = days.findIndex(item => item.date === date);
        if (index < 0) {
            if (refresh && dayDialog.open) dayDialog.close();
            return;
        }
        const day = days[index];
        const hours = dayHours(date);
        openDate = date;
        byId('weatherDayTitle').textContent = `${dayName(date) === 'Today' || dayName(date) === 'Tomorrow' ? `${dayName(date)} · ` : ''}${calendarDate(date)}`;
        byId('weatherDaySubtitle').textContent = `${locationName()} · ${Number(forecast.interval_hours) === 1 ? 'hour by hour' : '3-hour steps'}`;
        byId('dayPrevious').disabled = index === 0;
        byId('dayNext').disabled = index === days.length - 1;
        const markup = `<p class="wx-day-summary"><span class="wx-day-summary-icon" aria-hidden="true">${weatherIcon(day)}</span>${escapeHTML(daySummary(day, hours))}</p>
            ${dayStats(day)}
            ${hours.length ? `<figure class="wx-day-chart">
                <canvas id="dayChart" aria-hidden="true"></canvas>
                <figcaption><span class="wx-key-temp">Temperature</span><span class="wx-key-rain">Chance of rain</span><span class="wx-key-night">Night</span></figcaption>
            </figure>${hourTable(day, hours)}` : '<p class="wx-support">No hourly detail is left for this day.</p>'}`;
        const content = byId('dayDetailContent');
        if (content.dataset.markup !== markup) {
            const scroll = refresh ? content.querySelector('.wx-table-scroll')?.scrollLeft : 0;
            content.innerHTML = markup;
            content.dataset.markup = markup;
            if (scroll) content.querySelector('.wx-table-scroll').scrollLeft = scroll;
            if (!refresh) dayDialog.scrollTop = 0;
        }
        if (!dayDialog.open) dayDialog.showModal();
        const canvas = byId('dayChart');
        dayChartObserver.disconnect();
        if (canvas) {
            dayChartObserver.observe(canvas);
            drawDayChart(canvas, hours);
        }
    }

    function stepDay(direction) {
        const days = forecastDays();
        const next = days[days.findIndex(day => day.date === openDate) + direction];
        if (next) openDay(next.date);
    }

    function setView(view) {
        byId('weeklyForecast').classList.toggle('is-list', view === 'list');
        app.querySelectorAll('[data-view]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.view === view));
        });
        preferences.view = view;
    }

    function reportLines() {
        const lines = [`Weather in ${locationName()}`];
        if (current) {
            lines.push('', `${temperature(current.temperature)} · ${current.description} · Feels like ${temperature(current.feels_like)}`,
                `Humidity ${measure(current.humidity, '%')} · Wind ${windText(current.wind_speed, current.wind_direction)}`);
        }
        if (forecast) {
            const brief = hourlyBrief(upcomingHours(24));
            if (brief) lines.push('', brief);
            lines.push('', 'Next 12 hours', ...upcomingHours(12).map(hour =>
                `${when(hour)} · ${temperature(hour.temperature)} · ${hour.description} · Rain ${rainText(hour)} · Wind ${windText(hour.wind_speed, hour.wind_direction)}`));
            lines.push('', 'Daily forecast', ...forecastDays().map(day =>
                `${calendarDate(day.date)} · ${temperature(day.temp_max)} / ${temperature(day.temp_min)} · ${day.description} · Rain ${measure(day.precipitation, '%')}${Number.isFinite(day.precipitation_mm) ? `, ${millimetres(day.precipitation_mm)}` : ''}`));
        }
        lines.push('', forecast?.provider === 'open-meteo'
            ? 'Forecast by Open-Meteo.com (CC BY 4.0). Current conditions from OpenWeather.' : 'Weather data from OpenWeather.');
        return lines;
    }

    function exportWeather(format) {
        shareDialog.close();
        const text = reportLines().join('\n');
        if (format === 'whatsapp') {
            window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
            return;
        }
        if (format === 'print') {
            const printable = document.createElement('div');
            printable.className = 'wx-print-summary';
            printable.textContent = text;
            document.body.append(printable);
            try {
                window.print();
            } finally {
                printable.remove();
            }
            return;
        }
        const name = locationName();
        const unit = preferences.fahrenheit ? 'F' : 'C';
        const rows = [[
            'Type', 'Date', 'Time', 'Location', `Temp (°${unit})`, `Feels like (°${unit})`, 'Description', 'Precipitation chance (%)',
            'Precipitation (mm)', 'Wind (km/h)', 'Wind direction', 'Gusts (km/h)', 'Humidity (%)', 'UV index', `High (°${unit})`, `Low (°${unit})`
        ]];
        if (current) {
            rows.push(['Current', localDate(Date.now(), current.timezone ?? 0), localTime(current.dt, current.timezone), name,
                tempNumber(current.temperature), tempNumber(current.feels_like), current.description, '', current.rain_mm,
                current.wind_speed, windDirection(current.wind_direction), current.wind_gust, current.humidity]);
        }
        if (forecast) {
            rows.push(...forecast.hourly.filter(hour => hour.timestamp + intervalSeconds() > Date.now() / 1000).map(hour => [
                'Hour', hour.date, hour.time, name, tempNumber(hour.temperature), tempNumber(hour.feels_like), hour.description,
                hour.precipitation, hourPrecipitation(hour), hour.wind_speed, windDirection(hour.wind_direction), hour.wind_gust,
                hour.humidity, hour.uv_index
            ]));
            rows.push(...forecastDays().map(day => ['Day', day.date, '', name, '', '', day.description, day.precipitation,
                day.precipitation_mm, day.wind_max ?? day.wind_speed, windDirection(day.wind_direction), day.wind_gust_max,
                day.humidity, day.uv_index_max, tempNumber(day.temp_max), tempNumber(day.temp_min)]));
        }
        const csv = rows.map(row => Array.from({ length: rows[0].length }, (_, index) => {
            const cell = row[index];
            if (typeof cell !== 'string') return cell ?? '';
            const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(cell) ? `'${cell}` : cell;
            return `"${safe.replaceAll('"', '""')}"`;
        }).join(',')).join('\r\n');
        const blob = new Blob([format === 'csv' ? csv : text], {
            type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8'
        });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `weather-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.${format === 'csv' ? 'csv' : 'txt'}`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    searchInput.addEventListener('input', startSearch);
    searchInput.addEventListener('focus', startSearch);
    searchInput.addEventListener('blur', closeSearch);
    searchResults.addEventListener('mousedown', event => event.preventDefault());
    searchResults.addEventListener('click', event => {
        const option = event.target.closest('[data-result]');
        if (option) chooseResult(Number(option.dataset.result));
    });
    searchInput.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !searchPopover.hidden) {
            event.preventDefault();
            closeSearch();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (searchPopover.hidden) startSearch();
            if (!results.length) return;
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            const index = activeResult < 0 ? (delta > 0 ? 0 : results.length - 1) : (activeResult + delta + results.length) % results.length;
            highlightResult(index);
            searchResults.children[index].scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter' && !searchPopover.hidden && results.length) {
            event.preventDefault();
            chooseResult(Math.max(activeResult, 0));
        }
    });
    locationButton.hidden = false;
    locationButton.addEventListener('click', () => useDeviceLocation());
    refreshButton.addEventListener('click', () => loadWeather());
    unitButton.addEventListener('click', () => {
        preferences.fahrenheit = !preferences.fahrenheit;
        unitButton.setAttribute('aria-pressed', String(preferences.fahrenheit));
        savePreferences();
        renderWeather();
    });
    for (const button of chartModes) {
        button.addEventListener('click', () => {
            forecastMetric = button.dataset.metric;
            renderForecastChart(displayedHours);
        });
    }
    forecastSlots.addEventListener('click', event => {
        const button = event.target.closest('button[data-time]');
        if (!button) return;
        selectedTime = Number(button.dataset.time);
        paintForecastSelection();
    });
    forecastSlots.addEventListener('keydown', event => {
        const button = event.target.closest('button[data-time]');
        if (!button || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const neighbors = {
            ArrowLeft: button.previousElementSibling,
            ArrowRight: button.nextElementSibling,
            Home: forecastSlots.firstElementChild,
            End: forecastSlots.lastElementChild
        };
        event.preventDefault();
        const next = neighbors[event.key];
        if (!next) return;
        selectedTime = Number(next.dataset.time);
        paintForecastSelection();
        next.focus();
    });
    rainButton.addEventListener('click', () => {
        if (rainTime !== null) showHourInChart(rainTime, 'precipitation');
    });
    byId('alertList').addEventListener('click', event => {
        const alert = event.target.closest('.wx-alert');
        if (!alert) return;
        if (alert.dataset.date) openDay(alert.dataset.date);
        else showHourInChart(Number(alert.dataset.time));
    });
    new ResizeObserver(drawForecast).observe(forecastCanvas);
    byId('weatherShare').addEventListener('click', () => shareDialog.showModal());
    byId('weeklyForecast').addEventListener('click', event => {
        const button = event.target.closest('[data-date]');
        if (button) openDay(button.dataset.date);
    });
    byId('dayPrevious').addEventListener('click', () => stepDay(-1));
    byId('dayNext').addEventListener('click', () => stepDay(1));
    dayDialog.addEventListener('keydown', event => {
        if (event.target.closest('.wx-table-scroll')) return;
        if (event.key === 'ArrowLeft') stepDay(-1);
        if (event.key === 'ArrowRight') stepDay(1);
    });
    dayDialog.addEventListener('close', () => {
        openDate = null;
        dayChartObserver.disconnect();
    });
    app.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
        setView(button.dataset.view);
        savePreferences();
    }));
    shareDialog.querySelectorAll('[data-export]').forEach(button => button.addEventListener('click', () => exportWeather(button.dataset.export)));

    setView(preferences.view === 'cards' ? 'cards' : 'list');
    preferences.fahrenheit = preferences.fahrenheit === true;
    unitButton.hidden = false;
    unitButton.setAttribute('aria-pressed', String(Boolean(preferences.fahrenheit)));
    const tracked = settings.trackedLocation && { ...settings.trackedLocation,
        name: 'Last shared location', source: 'Last shared location', useProviderName: true };
    const query = new URLSearchParams(window.location.search);
    const linked = query.get('lat')?.trim() && query.get('lon')?.trim()
        ? { lat: Number(query.get('lat')), lon: Number(query.get('lon')), name: 'Your location', useProviderName: true }
        : null;
    const tripDestination = query.get('place')?.trim().slice(0, searchInput.maxLength);
    const destinationCity = tripDestination && places.find(place => place.name.toLowerCase() === tripDestination.toLowerCase());
    if (validPlace(linked)) {
        selectPlace(linked);
    } else if (destinationCity) {
        selectPlace(destinationCity);
    } else if (tripDestination) {
        renderQuickPlaces();
        searchInput.value = tripDestination;
        searchInput.focus();
    } else if (validPlace(preferences.recent)) {
        selectPlace(preferences.recent);
    } else if (validPlace(settings.savedCity)) {
        selectPlace({ ...settings.savedCity, source: 'Saved city' });
    } else if (validPlace(tracked)) {
        selectPlace(tracked);
    } else {
        const defaultPlace = { ...settings.defaultCity, source: 'Default city' };
        selectPlace(defaultPlace);
        weather.hasLocationPermission().then(granted => {
            if (granted && location?.source === 'Default city') useDeviceLocation(true);
        });
    }

    function refreshForecast(afterReconnect = false) {
        const due = Date.now() - lastWeatherAttempt >= 600000 || afterReconnect;
        if (due && location && navigator.onLine && !document.hidden && !weatherRequest && !locationButton.disabled
            && !dayDialog.open && !shareDialog.open) {
            loadWeather(true);
        } else if (!document.hidden && forecast && !weatherRequest) {
            // Move the hourly strip on as hours pass between downloads.
            renderWeather();
        }
    }

    setInterval(refreshForecast, 60000);
    document.addEventListener('visibilitychange', () => refreshForecast());
    window.addEventListener('online', () => refreshForecast(true));
})();
