'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require routerpanel.common as rp';

const h = rp.h;
const callTimezones = rpc.declare({ object: 'luci', method: 'getTimezones', expect: { '': {} } });
const callPassword = rpc.declare({ object: 'luci', method: 'setPassword', params: [ 'username', 'password' ], expect: { result: false } });
const callReboot = rpc.declare({ object: 'system', method: 'reboot' });

const val = id => document.getElementById(id).value.trim();
const toInt = ip => ip.split('.').reduce((n, x) => n * 256 + +x, 0);
const isIp = s => /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split('.').every(x => +x <= 255);
const isMask = s => isIp(s) && /^1{8,30}0+$/.test(toInt(s).toString(2).padStart(32, '0'));
const prefixMask = n => [ 0, 8, 16, 24 ].map(o => 256 - Math.pow(2, 8 - Math.min(Math.max(n - o, 0), 8))).join('.');
const sameNet = (a, b, m) => a.split('.').every((x, i) => (x & m.split('.')[i]) === (b.split('.')[i] & m.split('.')[i]));

return view.extend({
	handleSave: null, handleSaveApply: null, handleReset: null,

	load() {
		return Promise.all([ L.resolveDefault(callTimezones(), {}), rp.status(), uci.load([ 'system', 'network', 'dhcp' ]) ]);
	},

	lanAddress() {
		const raw = String(rp.first(uci.get('network', 'lan', 'ipaddr')) || '');
		const [ ip, bits ] = raw.split('/');
		return { ip: ip, mask: bits ? prefixMask(+bits) : uci.get('network', 'lan', 'netmask') || '255.255.255.0' };
	},

	validate() {
		const e = [], proto = val('lan-proto');
		if (!/^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(val('hostname')))
			e.push('裝置名稱只能用英文、數字和減號，最多 63 個字，而且不能以減號開頭或結尾。');
		if (proto === 'static') {
			const ip = val('lan-ip'), mask = val('lan-mask'), gw = val('lan-gw');
			if (!isIp(ip) || !isMask(mask))
				e.push('請填入正確的 IP 位址和子網路遮罩，例如 192.168.1.2 和 255.255.255.0。');
			else if (gw && (!isIp(gw) || !sameNet(ip, gw, mask) || gw === ip))
				e.push('預設閘道要和這台的 IP 在同一個網段，而且不能是同一個位址。');
			if (val('lan-dns').split(/[\s,]+/).filter(x => x).some(x => !isIp(x) && !/^[0-9a-f:]+$/i.test(x)))
				e.push('DNS 伺服器要填 IP 位址，多個請用空格分開。');
		}
		if (document.getElementById('dhcp-on').checked) {
			if (proto !== 'static')
				e.push('要啟用 DHCP 伺服器，區域網路要先改用固定 IP。');
			const start = +val('dhcp-start'), limit = +val('dhcp-limit');
			if (!Number.isInteger(start) || !Number.isInteger(limit) || start < 2 || limit < 1 || start + limit - 1 > 254)
				e.push('DHCP 的起始號碼要在 2 以上，而且發放範圍不能超過 254。');
			if (!/^(\d+[mhd]|infinite)$/.test(val('dhcp-lease')))
				e.push('租約時間請填 12h、30m 或 7d 這種格式。');
		}
		if (this.hasWan) {
			const p = val('wan-proto');
			if (p === 'pppoe' && (!val('wan-user') || !document.getElementById('wan-pass').value))
				e.push('PPPoE 需要填帳號和密碼。');
			if (p === 'static' && (!isIp(val('wan-ip')) || !isMask(val('wan-mask')) || !isIp(val('wan-gw'))))
				e.push('WAN 固定 IP 需要填 IP 位址、子網路遮罩和預設閘道。');
		}
		return e;
	},

	commit() {
		let n = 0, lan = false;
		const put = (c, s, o, v) => { const ch = rp.put(c, s, o, v); if (ch) n++; return ch; };
		const sys = uci.sections('system', 'system')[0]['.name'];
		put('system', sys, 'hostname', val('hostname'));
		const zone = val('zone');
		if (zone !== (uci.get('system', sys, 'zonename') || 'UTC')) {
			put('system', sys, 'zonename', zone);
			put('system', sys, 'timezone', (this.zones[zone] || {}).tzstring || 'GMT0');
		}

		const proto = val('lan-proto'), cur = this.lanAddress(), was = uci.get('network', 'lan', 'proto');
		if (proto !== was) { put('network', 'lan', 'proto', proto); lan = true; }
		if (proto === 'static') {
			if (was !== 'static' || val('lan-ip') !== cur.ip || val('lan-mask') !== cur.mask) {
				uci.set('network', 'lan', 'ipaddr', val('lan-ip'));
				uci.set('network', 'lan', 'netmask', val('lan-mask'));
				n++; lan = true;
			}
			if (put('network', 'lan', 'gateway', val('lan-gw'))) lan = true;
			const dns = val('lan-dns').split(/[\s,]+/).filter(x => x);
			if (dns.join(' ') !== L.toArray(uci.get('network', 'lan', 'dns')).join(' ')) {
				dns.length ? uci.set('network', 'lan', 'dns', dns) : uci.unset('network', 'lan', 'dns');
				n++;
			}
		} else if (was === 'static') {
			[ 'ipaddr', 'netmask', 'gateway', 'dns' ].forEach(o => uci.unset('network', 'lan', o));
		}

		const serve = document.getElementById('dhcp-on').checked;
		if (serve !== this.dhcpOn) {
			if (!uci.get('dhcp', 'lan')) {
				uci.add('dhcp', 'dhcp', 'lan');
				uci.set('dhcp', 'lan', 'interface', 'lan');
			}
			put('dhcp', 'lan', 'ignore', serve ? null : '1');
			if (serve)
				put('dhcp', 'lan', 'dhcpv4', 'server');
		}
		if (serve) {
			put('dhcp', 'lan', 'start', val('dhcp-start'));
			put('dhcp', 'lan', 'limit', val('dhcp-limit'));
			put('dhcp', 'lan', 'leasetime', val('dhcp-lease'));
		}

		if (this.hasWan) {
			const p = val('wan-proto');
			put('network', 'wan', 'proto', p);
			if (p === 'pppoe') {
				put('network', 'wan', 'username', val('wan-user'));
				put('network', 'wan', 'password', document.getElementById('wan-pass').value);
			} else if (p === 'static') {
				put('network', 'wan', 'ipaddr', val('wan-ip'));
				put('network', 'wan', 'netmask', val('wan-mask'));
				put('network', 'wan', 'gateway', val('wan-gw'));
			}
		}
		return { n: n, lan: lan, ip: proto === 'static' ? val('lan-ip') : null };
	},

	apply() {
		if (!rp.showErrors(this.errors, this.validate()))
			return;
		const cur = this.lanAddress(), proto = val('lan-proto');
		const moving = proto !== uci.get('network', 'lan', 'proto') || (proto === 'static' && (val('lan-ip') !== cur.ip || val('lan-mask') !== cur.mask));
		const serving = document.getElementById('dhcp-on').checked && !this.dhcpOn;
		const lines = [];
		if (moving)
			lines.push(proto === 'static' ? `管理頁的位址會變成 http://${val('lan-ip')}/，目前的連線會中斷。`
				: '這台會改向主路由器取得 IP。套用後請到主路由器的用戶端清單查新的位址。', '這項變更不會自動還原，請先確認內容正確。');
		if (serving)
			lines.push('網路裡如果已經有主路由器在發 IP，再開一台 DHCP 伺服器會讓裝置斷線。只有這台是主路由器時才啟用。');
		const ask = lines.length ? rp.confirm('套用分享器設定', lines, '套用', true) : Promise.resolve(true);
		return ask.then(ok => {
			if (!ok)
				return;
			const r = this.commit();
			if (!r.n)
				return ui.addTimeLimitedNotification(null, h('p', {}, '設定沒有變更。'), 4000, 'info');
			return uci.save().then(() => {
				ui.changes.apply(!moving);
				if (moving && r.ip)
					setTimeout(() => { location.href = `http://${r.ip}/`; }, 12000);
			});
		});
	},

	changePassword() {
		const a = document.getElementById('pw-new').value, b = document.getElementById('pw-again').value;
		const e = [];
		if (a.length < 8) e.push('管理密碼至少要 8 個字。');
		if (a !== b) e.push('兩次輸入的管理密碼不一樣。');
		if (!rp.showErrors(this.errors, e))
			return;
		return callPassword('root', a).then(ok => {
			ui.addTimeLimitedNotification(null, h('p', {}, ok ? '管理密碼已變更，下次登入請用新密碼。' : '管理密碼沒有變更，請再試一次。'), 6000, ok ? 'success' : 'error');
			if (ok)
				[ 'pw-new', 'pw-again' ].forEach(id => { document.getElementById(id).value = ''; });
		});
	},

	reboot() {
		return rp.confirm('重新開機', [ '網路會中斷約 1 到 2 分鐘。' ], '重新開機', true).then(ok => {
			if (!ok)
				return;
			ui.showModal('正在重新開機', [ h('p', { 'class': 'spinning' }, '完成後會自動回到登入頁。') ]);
			return callReboot().then(() => ui.awaitReconnect(location.hostname));
		});
	},

	render(data) {
		this.zones = data[0];
		const s = data[1], sys = uci.sections('system', 'system')[0] || {};
		const lan = uci.get('network', 'lan') || {}, addr = this.lanAddress(), dhcp = uci.get('dhcp', 'lan') || {};
		const live = s.interfaces.find(i => i.interface === 'lan') || {};
		const liveIp = ((live['ipv4-address'] || [])[0] || {}).address;
		const wan = uci.get('network', 'wan');
		this.hasWan = !!wan;
		this.dhcpOn = !!uci.get('dhcp', 'lan') && !rp.on(dhcp.ignore) && dhcp.dhcpv4 !== 'disabled';
		this.errors = h('div', { 'class': 'rp-alert', 'role': 'alert', 'hidden': '' });

		const lanStatic = h('div', {},
			rp.row('IP 位址', rp.input('lan-ip', addr.ip || liveIp, { 'inputmode': 'decimal' })),
			rp.row('子網路遮罩', rp.input('lan-mask', addr.mask)),
			rp.row('預設閘道', rp.input('lan-gw', lan.gateway || (lan.proto !== 'static' ? ((live.route || []).find(r => r.target === '0.0.0.0') || {}).nexthop : '')), '當 AP 用時，填主路由器的 IP。'),
			rp.row('DNS 伺服器', rp.input('lan-dns', L.toArray(lan.dns).join(' ') || (lan.proto !== 'static' ? (live['dns-server'] || []).join(' ') : ''))));
		const lanProto = rp.select('lan-proto', [ [ 'dhcp', '自動取得（當 AP 用）' ], [ 'static', '固定 IP' ] ], lan.proto, ev => { lanStatic.hidden = ev.target.value !== 'static'; });
		lanStatic.hidden = lan.proto !== 'static';

		const pool = h('div', {},
			rp.row('起始號碼', rp.input('dhcp-start', dhcp.start || '100', { 'inputmode': 'numeric' }), '100 表示從 x.x.x.100 開始發。'),
			rp.row('發放數量', rp.input('dhcp-limit', dhcp.limit || '150', { 'inputmode': 'numeric' })),
			rp.row('租約時間', rp.input('dhcp-lease', dhcp.leasetime || '12h')));
		pool.hidden = !this.dhcpOn;

		let wanBox = h('p', { 'class': 'rp-note' }, '這台目前當 AP 用，由主路由器負責連上網際網路，所以沒有 WAN 設定。');
		if (wan) {
			const ppp = h('div', {}, rp.row('帳號', rp.input('wan-user', wan.username)), rp.row('密碼', rp.password('wan-pass', wan.password)));
			const fixed = h('div', {}, rp.row('IP 位址', rp.input('wan-ip', rp.first(wan.ipaddr))), rp.row('子網路遮罩', rp.input('wan-mask', wan.netmask || '255.255.255.0')), rp.row('預設閘道', rp.input('wan-gw', wan.gateway)));
			const sync = p => { ppp.hidden = p !== 'pppoe'; fixed.hidden = p !== 'static'; };
			wanBox = h('div', { 'class': 'rp-form' }, rp.row('連線類型', rp.select('wan-proto', [ [ 'dhcp', '自動取得 IP' ], [ 'pppoe', 'PPPoE（撥號上網）' ], [ 'static', '固定 IP' ] ], wan.proto, ev => sync(ev.target.value))), ppp, fixed);
			sync(wan.proto);
		}

		const zones = Object.keys(this.zones).sort().map(z => [ z, z ]);
		return rp.page(h('h2', {}, '分享器設定'), this.errors,
			rp.section('系統', null, h('div', { 'class': 'rp-form' },
				rp.row('裝置名稱', rp.input('hostname', sys.hostname, { 'maxlength': 63 })),
				rp.row('時區', rp.select('zone', zones.length ? zones : [ [ 'UTC', 'UTC' ] ], sys.zonename || 'UTC'), '台灣請選 Asia/Taipei。'))),
			rp.section('區域網路（LAN）', liveIp ? `目前的位址是 ${liveIp}。` : null, h('div', { 'class': 'rp-form' }, rp.row('取得 IP 的方式', lanProto), lanStatic)),
			rp.section('DHCP 伺服器', '替家裡的裝置分配 IP。一個網路只能有一台，通常由主路由器負責。', h('div', { 'class': 'rp-form' },
				rp.row('DHCP 伺服器', rp.toggle('dhcp-on', this.dhcpOn, '啟用', ev => { pool.hidden = !ev.target.checked; })), pool)),
			rp.section('網際網路（WAN）', null, wanBox),
			h('div', { 'class': 'rp-actions' }, h('button', { 'type': 'button', 'class': 'rp-btn rp-btn-main', 'click': () => this.apply() }, '套用本頁面設定')),
			rp.section('管理密碼', '登入這個管理頁和 SSH 用的密碼，按下按鈕就會立即變更。', h('div', { 'class': 'rp-form' },
				rp.row('新密碼', rp.password('pw-new', '')), rp.row('再輸入一次', rp.password('pw-again', ''))),
				h('div', { 'class': 'rp-actions' }, h('button', { 'type': 'button', 'class': 'rp-btn', 'click': () => this.changePassword() }, '變更密碼'))),
			rp.section('維護', null, h('div', { 'class': 'rp-inline' },
				h('a', { 'class': 'rp-btn', 'href': L.url('admin/system/flash') }, '備份與韌體升級'),
				h('button', { 'type': 'button', 'class': 'rp-btn rp-btn-danger', 'click': () => this.reboot() }, '重新開機'))));
	}
});
