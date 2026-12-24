#!/bin/sh
# Reduce the upstream MT7986 AX6000 defconfig to the JDCloud RE-CP-03 only,
# with the packages a PPPoE main router needs.
set -eu
sed -E '/CONFIG_TARGET_(DEVICE_|MULTI_PROFILE|PER_DEVICE_ROOTFS)/d' \
	defconfig/mt7986-ax6000.config > .config
packages="
	ppp ppp-mod-pppoe odhcp6c odhcpd-ipv6only firewall4 dnsmasq-full
	luci luci-app-routerpanel luci-theme-routerslate luci-theme-material
	luci-app-ddns ddns-scripts-services
	luci-app-upnp luci-app-watchcat luci-app-wifischedule luci-app-wol
	luci-app-statistics
	crowdsec-firewall-bouncer luci-app-crowdsec-firewall-bouncer
	e2fsprogs f2fsck mkf2fs uboot-envtools
"
echo 'CONFIG_TARGET_mediatek_filogic_DEVICE_jdcloud_re-cp-03=y' >> .config
echo 'CONFIG_LUCI_LANG_zh_Hans=y' >> .config
echo 'CONFIG_LUCI_LANG_zh_Hant=y' >> .config
for p in $packages; do echo "CONFIG_PACKAGE_$p=y" >> .config; done
make defconfig
missing=0
for want in \
	CONFIG_TARGET_mediatek_filogic_DEVICE_jdcloud_re-cp-03=y \
	CONFIG_MTK_CHIP_MT7986=y \
	$(for p in $packages kmod-mt_wifi kmod-warp mtwifi-cfg-ucode luci-app-mtwifi-cfg luci-i18n-base-zh-tw; do echo "CONFIG_PACKAGE_$p=y"; done)
do
	grep -qx "$want" .config || { echo "::error::missing $want"; missing=1; }
done
! grep -E '^CONFIG_PACKAGE_kmod-(mt76|mt7915e).*=y' .config || { echo "::error::open source mt76 selected"; missing=1; }
exit $missing
