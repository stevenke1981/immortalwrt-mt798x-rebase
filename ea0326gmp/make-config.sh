#!/bin/sh
# Reduce the upstream MT7981 defconfig to the Nokia EA0326GMP only.
set -eu
sed -E \
	-e '/CONFIG_TARGET_(DEVICE_|MULTI_PROFILE|PER_DEVICE_ROOTFS)/d' \
	-e '/CONFIG_PACKAGE_(luci-app-upnp|luci-i18n-upnp-zh-cn|miniupnpd)=/d' \
	defconfig/mt7981-ax3000.config > .config
cat >> .config <<EOF
CONFIG_TARGET_mediatek_filogic_DEVICE_nokia_ea0326gmp=y
CONFIG_PACKAGE_luci=y
CONFIG_PACKAGE_luci-app-routerpanel=y
CONFIG_PACKAGE_luci-theme-routerslate=y
CONFIG_LUCI_LANG_zh_Hans=y
CONFIG_LUCI_LANG_zh_Hant=y
EOF
make defconfig
for want in \
	CONFIG_TARGET_mediatek_filogic_DEVICE_nokia_ea0326gmp=y \
	CONFIG_PACKAGE_kmod-mt_wifi=y \
	CONFIG_PACKAGE_kmod-warp=y \
	CONFIG_PACKAGE_mtwifi-cfg-ucode=y \
	CONFIG_PACKAGE_luci-app-mtwifi-cfg=y \
	CONFIG_PACKAGE_luci-app-routerpanel=y \
	CONFIG_PACKAGE_luci-theme-routerslate=y \
	CONFIG_PACKAGE_luci-i18n-base-zh-tw=y
do
	grep -qx "$want" .config || { echo "::error::missing $want"; exit 1; }
done
! grep -E '^CONFIG_PACKAGE_kmod-(mt76|mt7915e).*=y' .config || { echo "::error::open source mt76 selected"; exit 1; }
