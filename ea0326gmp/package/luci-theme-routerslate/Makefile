# SPDX-License-Identifier: Apache-2.0
include $(TOPDIR)/rules.mk

LUCI_TITLE:=Router Slate Theme
LUCI_DEPENDS:=+luci-theme-material
LUCI_PKGARCH:=all
LUCI_MINIFY_CSS:=0
PKG_VERSION:=1.0
PKG_LICENSE:=Apache-2.0

define Package/luci-theme-routerslate/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete luci.themes.RouterSlate
	[ "$$(uci -q get luci.main.mediaurlbase)" = /luci-static/routerslate ] && uci set luci.main.mediaurlbase=/luci-static/material
	uci commit luci
}
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
