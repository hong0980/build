include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-myshaper
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

LUCI_TITLE:=Per-device bandwidth shaper (nft mark + tc HTB/fq_codel)
LUCI_DEPENDS:=+luci-base +nftables +kmod-nft-socket +ip-full
LUCI_PKGARCH:=all

define Package/$(PKG_NAME)/conffiles
/etc/config/myshaper
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
