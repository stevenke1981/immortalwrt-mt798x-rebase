'use strict';
'require view';
'require poll';
'require uci';
'require fs';
'require routerpanel.common as rp';

const h = rp.h;

function facts(rows) {
	return h('dl', { 'class': 'rp-facts' }, rows.filter(r => r).map(r => [ h('dt', {}, r[0]), h('dd', { 'class': r[2] || '' }, r[1] ?? '未知') ]));
}

function signalWord(dbm) {
	return dbm >= -60 ? '很好' : dbm >= -70 ? '普通' : '偏弱';
}

return view.extend({
	handleSave: null, handleSaveApply: null, handleReset: null,
	selected: 'ap', net: null, netTime: 0, prev: null, rates: {},

	load() {
		return uci.load([ 'wireless', 'network' ]).then(() => rp.status());
	},

	probe() {
		if (Date.now() - this.netTime < 30000)
			return Promise.resolve();
		this.netTime = Date.now();
		return fs.exec('/bin/ping', [ '-c', '1', '-W', '2', '1.1.1.1' ]).then(r => {
			const ms = /time=([\d.]+)/.exec(r.stdout || '');
			this.net = { ok: r.code === 0, ms: ms ? Math.round(+ms[1]) : null };
		}).catch(() => { this.net = { ok: false, ms: null, denied: true }; });
	},

	digest(s) {
		const up = s.interfaces.find(i => i.up && (i.route || []).some(r => r.target === '0.0.0.0' && r.mask === 0));
		const lan = s.interfaces.find(i => i.interface === 'lan') || {};
		s.gateway = up ? (up.route.find(r => r.target === '0.0.0.0') || {}).nexthop : null;
		s.dns = up ? (up['dns-server'] || []).join('、') : null;
		s.routed = !!(up && up.interface !== 'lan');
		s.lan = lan;
		s.ip = ((lan['ipv4-address'] || [])[0] || {}).address;
		s.ports = Object.values(s.devices).filter(d => !d.wireless && (d.devtype === 'dsa' || /^(lan|wan|eth)\d*$/.test(d.name)))
			.filter(d => !Object.values(s.devices).some(x => x.parent === d.name))
			.sort((a, b) => a.name < b.name ? -1 : 1);
		const linked = s.ports.filter(p => p.link && p.link.carrier);
		s.linked = linked;
		s.uplink = s.routed ? s.ports.find(p => p.name === up.l3_device || p.name === up.device) || null : linked.length === 1 ? linked[0] : null;

		if (this.prev) {
			const dt = (s.time - this.prev.time) / 1000;
			s.ports.forEach(p => {
				const o = this.prev.devices[p.name];
				if (o && dt > 0 && p.stats.rx_bytes >= o.stats.rx_bytes && p.stats.tx_bytes >= o.stats.tx_bytes)
					this.rates[p.name] = { rx: (p.stats.rx_bytes - o.stats.rx_bytes) / dt, tx: (p.stats.tx_bytes - o.stats.tx_bytes) / dt };
			});
		}
		this.prev = s;

		const own = new Set(Object.values(s.devices).map(d => (d.mac || '').toUpperCase()));
		const wifi = new Set(s.radios.flatMap(r => r.clients.map(c => c.mac.toUpperCase())));
		s.others = Object.keys(s.hints).filter(m => !own.has(m) && !wifi.has(m) && (s.hints[m].ipaddrs || []).length)
			.map(m => Object.assign({ mac: m }, rp.hostName(s.hints, m)))
			.sort((a, b) => (a.ip === s.gateway ? -1 : b.ip === s.gateway ? 1 : 0) || a.ip.localeCompare(b.ip, 'en', { numeric: true }));
		s.meshLoop = s.linked.length > 0 && s.radios.some(r => r.mesh.some(m => !rp.on(m.disabled)) && !rp.on(r.dev.disabled));
		return s;
	},

	node(id, iconName, title, sub, state) {
		const active = this.selected === id;
		return h('button', {
			'type': 'button', 'class': `rp-node rp-node-${id.split(':')[0]}${active ? ' is-active' : ''}${state ? ' is-' + state : ''}`,
			'aria-pressed': active ? 'true' : 'false', 'data-node': id,
			'click': () => { this.selected = id; this.draw(); this.root.querySelector(`[data-node="${id}"]`).focus(); }
		}, rp.icon(iconName), h('span', { 'class': 'rp-node-text' }, h('strong', {}, title), h('span', {}, sub)));
	},

	link(mbps, label) {
		const cls = !(mbps > 0) ? 'is-down' : mbps < 1000 ? 'is-slow' : 'is-fast';
		return h('div', { 'class': `rp-link ${cls}` }, h('span', {}, label));
	},

	clientList(clients, s) {
		if (!clients.length)
			return h('p', { 'class': 'rp-empty' }, '目前沒有裝置連上這個頻段。');
		return h('ul', { 'class': 'rp-clients' }, clients.slice().sort((a, b) => b.signal - a.signal).map(c => {
			const host = rp.hostName(s.hints, c.mac);
			return h('li', {}, h('strong', {}, host.name || c.mac),
				h('span', {}, host.name ? `${host.ip || c.mac}` : host.ip || '沒有取得 IP'),
				h('span', { 'class': 'rp-signal' }, `訊號${signalWord(c.signal)}（${c.signal} dBm）`,
					c.tx && c.tx.rate ? `，${Math.round(c.tx.rate / 1000)} Mbps` : ''));
		}));
	},

	detail(s) {
		const id = this.selected;
		if (id === 'internet')
			return [ h('h3', {}, '網際網路'), facts([
				[ '連線狀態', !this.net ? '檢查中' : this.net.ok ? '已連線' : this.net.denied ? '無法檢查' : '連不上', this.net && !this.net.ok ? 'is-bad' : '' ],
				[ '對外延遲', this.net && this.net.ms != null ? `${this.net.ms} ms` : '沒有資料' ],
				[ 'DNS 伺服器', s.dns || '未設定' ] ]) ];
		if (id === 'gateway') {
			const r = s.uplink && this.rates[s.uplink.name];
			return [ h('h3', {}, '主路由器'), facts([
				[ 'IP 位址', s.gateway || '找不到' ],
				[ '名稱', (s.others.find(o => o.ip === s.gateway) || {}).name || '未知' ],
				[ '連接方式', s.uplink ? `網路線 ${s.uplink.name}，${rp.speed(s.uplink.link.speed)}` : s.linked.length ? `網路線（${s.linked.map(p => p.name).join('、')}）` : '沒有網路線' ],
				r ? [ '下載', rp.rate(r.rx) ] : null, r ? [ '上傳', rp.rate(r.tx) ] : null ]),
				s.gateway ? h('a', { 'class': 'rp-btn', 'href': `http://${s.gateway}/`, 'target': '_blank', 'rel': 'noreferrer' }, '開啟主路由器管理頁') : null ];
		}
		if (id.startsWith('radio:')) {
			const r = s.radios.find(x => 'radio:' + x.name === id);
			if (r)
				return [ h('h3', {}, `Wi-Fi ${rp.bandName(r.band)}`), facts([
					[ '狀態', r.enabled ? r.up ? '運作中' : '啟動中' : '已關閉', r.enabled ? '' : 'is-off' ],
					[ '名稱（SSID）', r.ap ? r.ap.ssid : '未設定' ],
					[ '頻道', r.info.channel ? `${r.info.channel}${r.dev.channel === 'auto' ? '（自動）' : ''}` : '沒有資料' ],
					[ '頻寬', (/(\d+)$/.exec(r.dev.htmode || '') || [])[1] ? `${/(\d+)$/.exec(r.dev.htmode)[1]} MHz` : '自動' ] ]),
					h('h4', {}, `已連線裝置：${r.clients.length} 台`), this.clientList(r.clients, s),
					h('a', { 'class': 'rp-btn', 'href': L.url('admin/panel-wifi') }, '修改 Wi-Fi 設定') ];
		}
		if (id === 'lan')
			return [ h('h3', {}, '有線網路'), h('ul', { 'class': 'rp-ports' }, s.ports.map(p => {
				const v = p.link && p.link.carrier ? p.link.speed : 0;
				return h('li', { 'class': !v ? 'is-down' : v < 1000 ? 'is-slow' : 'is-fast' }, h('strong', {}, p.name), h('span', {}, rp.speed(v)));
			})), h('h4', {}, `區域網路裡的其他裝置：${s.others.length} 台`),
			h('p', { 'class': 'rp-hint' }, '這台分享器看得到的裝置，不一定直接插在它的網路孔上。'),
			h('ul', { 'class': 'rp-clients' }, s.others.map(o => h('li', {}, h('strong', {}, o.name || o.ip), h('span', {}, o.name ? o.ip : o.mac)))) ];

		const mem = s.info.memory, used = Math.round((mem.total - mem.available) / mem.total * 100);
		return [ h('h3', {}, s.board.hostname), facts([
			[ '型號', s.board.model ], [ '韌體', s.board.release.description ], [ 'IP 位址', s.ip || '沒有取得' ],
			[ '已開機', rp.duration(s.info.uptime) ], [ '系統負載', (s.info.load[0] / 65536).toFixed(2) ], [ '記憶體', `已使用 ${used}%` ] ]),
			h('div', { 'class': 'rp-meter', 'role': 'img', 'aria-label': `記憶體已使用 ${used}%` }, h('span', { 'style': `width:${used}%` })),
			h('a', { 'class': 'rp-btn', 'href': L.url('admin/panel-setup') }, '分享器設定') ];
	},

	draw() {
		const s = this.s, upSpeed = s.uplink ? s.uplink.link.speed : s.linked.length ? Math.max(...s.linked.map(p => p.link.speed)) : 0;
		const r = s.uplink && this.rates[s.uplink.name];
		const slow = s.linked.filter(p => p.link.speed > 0 && p.link.speed < 1000);
		this.root.replaceChildren(
			s.meshLoop ? h('div', { 'class': 'rp-alert' }, h('strong', {}, '網路線和無線 Mesh 同時開著'),
				h('p', {}, '流量可能會繞去比較慢的無線那條。已經接網路線的話，請在 Wi-Fi 設定關閉 Mesh。')) : '',
			slow.length ? h('div', { 'class': 'rp-alert' }, h('strong', {}, `${slow.map(p => p.name).join('、')} 只有 ${rp.speed(slow[0].link.speed)}`),
				h('p', {}, '如果另一端支援 1 Gbps，請重插或更換網路線。')) : '',
			h('div', { 'class': 'rp-map' },
				h('div', { 'class': 'rp-topology' },
					this.node('internet', 'internet', '網際網路', !this.net ? '檢查中' : this.net.ok ? `已連線${this.net.ms != null ? `，${this.net.ms} ms` : ''}` : this.net.denied ? '無法檢查' : '連不上', this.net && !this.net.ok ? 'bad' : ''),
					this.link(s.gateway ? 1000 : 0, ''),
					s.routed ? '' : this.node('gateway', 'router', '主路由器', s.gateway || '找不到', s.gateway ? '' : 'bad'),
					s.routed ? '' : this.link(upSpeed, upSpeed > 0 ? rp.speed(upSpeed) + (r ? `，下載 ${rp.rate(r.rx)}，上傳 ${rp.rate(r.tx)}` : '') : '沒有網路線'),
					this.node('ap', 'ap', s.board.hostname, s.board.model),
					h('div', { 'class': 'rp-branches' },
						s.radios.map(x => h('div', {}, this.node('radio:' + x.name, 'wifi', rp.bandName(x.band), x.enabled ? `${x.ap.ssid}，${x.clients.length} 台` : '已關閉', x.enabled ? '' : 'off'))),
						h('div', {}, this.node('lan', 'lan', '有線', `${s.linked.length} / ${s.ports.length} 孔使用中`)))),
				h('aside', { 'class': 'rp-panel', 'aria-live': 'off' }, this.detail(s))));
	},

	render(s) {
		this.root = h('div', {});
		this.s = this.digest(s);
		this.draw();
		poll.add(() => Promise.all([ rp.status(), this.probe() ]).then(r => {
			const focus = document.activeElement && document.activeElement.getAttribute('data-node');
			this.s = this.digest(r[0]);
			this.draw();
			if (focus)
				this.root.querySelector(`[data-node="${focus}"]`)?.focus();
		}), 5);
		return rp.page(h('h2', {}, '網路地圖'), this.root);
	}
});
