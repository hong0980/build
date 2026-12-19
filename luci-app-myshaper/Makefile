include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-myshaper
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_MAINTAINER:=you <you@example.com>
PKG_LICENSE:=Apache-2.0

LUCI_TITLE:=Per-device bandwidth shaper (nft mark + tc HTB/fq_codel)
LUCI_DEPENDS:=+luci-base +rpcd +rpcd-mod-file +nftables \
	+kmod-nft-socket +kmod-sched-htb +ip-full
LUCI_PKGARCH:=all

define Package/$(PKG_NAME)/conffiles
/etc/config/myshaper
endef

define Package/$(PKG_NAME)/install
	$(CP) ./root/* $(1)/

	chmod 755 \
		$(1)/etc/init.d/myshaper \
		$(1)/etc/hotplug.d/iface/99-myshaper \
		$(1)/etc/uci-defaults/99-myshaper \
		$(1)/usr/libexec/myshaper-monitor.sh

	chmod 644 \
		$(1)/etc/config/myshaper \
		$(1)/usr/share/luci/menu.d/luci-app-myshaper.json \
		$(1)/usr/share/rpcd/acl.d/luci-app-myshaper.json \
		$(1)/usr/share/rpcd/ucode/myshaper
endef

include $(TOPDIR)/luci.mk

# call BuildPackage - OpenWrt buildroot signature
