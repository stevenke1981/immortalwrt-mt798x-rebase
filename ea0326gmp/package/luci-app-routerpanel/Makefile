# SPDX-License-Identifier: Apache-2.0
include $(TOPDIR)/rules.mk

LUCI_TITLE:=Router panel: network map, Wi-Fi and router settings
LUCI_DEPENDS:=+luci-base +rpcd-mod-iwinfo +rpcd-mod-luci +rpcd-mod-file
LUCI_PKGARCH:=all
LUCI_MINIFY_JS:=0
LUCI_MINIFY_CSS:=0
PKG_VERSION:=1.0
PKG_LICENSE:=Apache-2.0

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
