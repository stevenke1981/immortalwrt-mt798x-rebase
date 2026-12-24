'use strict';
'require baseclass';
'require rpc';
'require uci';
'require ui';

const callBoard = rpc.declare({ object: 'system', method: 'board' });
const callInfo = rpc.declare({ object: 'system', method: 'info' });
const callWireless = rpc.declare({ object: 'luci-rpc', method: 'getWirelessDevices', expect: { '': {} } });
const callDevices = rpc.declare({ object: 'luci-rpc', method: 'getNetworkDevices', expect: { '': {} } });
const callHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callInterfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { interface: [] } });
const callAssoc = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: [ 'device' ], expect: { results: [] } });
const callFreq = rpc.declare({ object: 'iwinfo', method: 'freqlist', params: [ 'device' ], expect: { results: [] } });

/* Children always go in as an array: LuCI's E() parses a bare string as HTML,
 * and SSIDs and host names come from other people's devices. */
function h(tag, attrs, ...kids) {
	return E(tag, attrs || {}, kids.flat(Infinity).filter(k => k != null && k !== false));
}

const ICONS = {
	internet: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
	router: '<rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 16.5h.01M11 16.5h.01M7 13V5M17 13V5"/>',
	ap: '<path d="M4 15h16l-1.5 5h-13zM12 15v-4M8.5 8.5a5 5 0 0 1 7 0M5.5 5.5a9.2 9.2 0 0 1 13 0"/>',
	wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.8 12.6a9 9 0 0 1 12.4 0M9 16a4.5 4.5 0 0 1 6 0M12 19.5h.01"/>',
	lan: '<path d="M4 4h16v13h-3v3H7v-3H4zM8 4v5M12 4v5M16 4v5"/>'
};

function icon(name) {
	const span = E('span', { 'class': 'rp-icon', 'aria-hidden': 'true' });
	span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
	return span;
}

const first = v => Array.isArray(v) ? v[0] : v;
const on = v => v === '1' || v === true || v === 'on' || v === 'true' || v === 'yes' || v === 'enabled';

return baseclass.extend({
	h: h,
	icon: icon,
	first: first,
	on: on,
	callFreq: callFreq,

	page(...content) {
		return h('div', { 'class': 'rp' },
			E('link', { 'rel': 'stylesheet', 'href': L.resource('routerpanel/panel.css') + '?v=1' }),
			content);
	},

	section(title, note, ...content) {
		return h('section', { 'class': 'rp-section' },
			h('h3', {}, title), note ? h('p', { 'class': 'rp-note' }, note) : null, content);
	},

	row(label, field, hint) {
		const id = field.id || (field.querySelector && field.querySelector('[id]') || {}).id;
		return h('div', { 'class': 'rp-row' },
			h('label', id ? { 'class': 'rp-label', 'for': id } : { 'class': 'rp-label' }, label),
			h('div', { 'class': 'rp-field' }, field, hint ? h('p', { 'class': 'rp-hint' }, hint) : null));
	},

	input(id, value, attrs) {
		return E('input', Object.assign({ 'id': id, 'type': 'text', 'value': value ?? '', 'autocomplete': 'off' }, attrs || {}));
	},

	password(id, value) {
		const field = this.input(id, value, { 'type': 'password', 'autocomplete': 'new-password' });
		const toggle = h('button', { 'type': 'button', 'class': 'rp-btn rp-btn-small', 'aria-pressed': 'false', 'click': () => {
			const show = field.type === 'password';
			field.type = show ? 'text' : 'password';
			toggle.textContent = show ? '隱藏' : '顯示';
			toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
		} }, '顯示');
		return h('div', { 'class': 'rp-inline' }, field, toggle);
	},

	select(id, options, value, onchange) {
		const known = options.some(o => o[0] === value);
		const list = known || value == null ? options : options.concat([ [ value, value ] ]);
		const el = h('select', { 'id': id }, list.map(o => h('option', { 'value': o[0] }, o[1])));
		el.value = value ?? options[0][0];
		if (onchange)
			el.addEventListener('change', onchange);
		return el;
	},

	toggle(id, checked, label, onchange) {
		const box = E('input', { 'type': 'checkbox', 'id': id, 'role': 'switch' });
		box.checked = !!checked;
		if (onchange)
			box.addEventListener('change', onchange);
		return h('label', { 'class': 'rp-switch', 'for': id }, box, h('span', { 'class': 'rp-track', 'aria-hidden': 'true' }), h('span', {}, label));
	},

	showErrors(box, errors) {
		box.replaceChildren(...errors.map(e => h('p', {}, e)));
		box.hidden = !errors.length;
		if (errors.length)
			box.scrollIntoView({ block: 'center' });
		return !errors.length;
	},

	confirm(title, lines, action, danger) {
		return new Promise(resolve => {
			const done = ok => { ui.hideModal(); resolve(ok); };
			ui.showModal(title, [
				...lines.map(l => h('p', {}, l)),
				h('div', { 'class': 'right' },
					h('button', { 'class': 'btn cbi-button', 'click': () => done(false) }, '取消'), ' ',
					h('button', { 'class': 'btn cbi-button ' + (danger ? 'cbi-button-negative' : 'cbi-button-apply'), 'click': () => done(true) }, action))
			]);
		});
	},

	/* Set only what really changed, so an untouched field never ends up in the config. */
	put(config, section, option, value) {
		const old = uci.get(config, section, option);
		const next = value == null || value === '' ? null : value;
		if (String(first(old) ?? '') === String(first(next) ?? '') && !(Array.isArray(old) && old.length > 1))
			return false;
		if (next == null)
			uci.unset(config, section, option);
		else
			uci.set(config, section, option, next);
		return true;
	},

	bandName(band) {
		return { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' }[band] || band;
	},

	/* One entry per radio, with its main LAN access point and live state. */
	radios(wireless) {
		const ifaces = uci.sections('wireless', 'wifi-iface');
		return uci.sections('wireless', 'wifi-device').map(dev => {
			const name = dev['.name'];
			const mine = ifaces.filter(i => first(i.device) === name);
			const aps = mine.filter(i => (i.mode || 'ap') === 'ap');
			const ap = aps[0] || null;
			const state = wireless[name] || {};
			const live = ap ? (state.interfaces || []).find(i => i.section === ap['.name']) : null;
			const band = dev.band || (/a/.test(dev.hwmode || '') ? '5g' : '2g');
			return {
				name: name, band: band, dev: dev, ap: ap, extra: Math.max(aps.length - 1, 0),
				mesh: mine.filter(i => i.mode === 'mesh'),
				mtwifi: dev.type === 'mtwifi',
				ifname: live ? live.ifname : null,
				info: Object.assign({}, state.iwinfo, live ? live.iwinfo : null),
				enabled: !!ap && !on(dev.disabled) && !on(ap.disabled),
				up: !!(state.up && live)
			};
		}).sort((a, b) => a.band < b.band ? -1 : a.band > b.band ? 1 : 0);
	},

	status() {
		return Promise.all([
			callBoard(), callInfo(), callWireless(), callDevices(), callHints(), callInterfaces()
		]).then(r => {
			const s = { board: r[0], info: r[1], wireless: r[2], devices: r[3], hints: r[4], interfaces: r[5], time: Date.now() };
			s.radios = this.radios(s.wireless);
			return Promise.all(s.radios.map(x => x.ifname ? L.resolveDefault(callAssoc(x.ifname), []) : [])).then(lists => {
				s.radios.forEach((x, i) => { x.clients = lists[i]; });
				return s;
			});
		});
	},

	hostName(hints, mac) {
		const e = hints[String(mac).toUpperCase()] || {};
		return { name: e.name ? e.name.replace(/\.lan$/, '') : null, ip: (e.ipaddrs || [])[0] || null };
	},

	speed(mbps) {
		return !(mbps > 0) ? '未連線' : mbps >= 1000 ? `${mbps / 1000} Gbps` : `${mbps} Mbps`;
	},

	rate(bytesPerSec) {
		const m = bytesPerSec * 8 / 1e6;
		return m >= 100 ? `${m.toFixed(0)} Mbps` : m >= 0.1 ? `${m.toFixed(1)} Mbps` : `${(m * 1000).toFixed(0)} Kbps`;
	},

	duration(sec) {
		const d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
		return d ? `${d} 天 ${hr} 小時` : hr ? `${hr} 小時 ${m} 分` : `${m} 分鐘`;
	}
});
