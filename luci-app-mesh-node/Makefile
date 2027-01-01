include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-mesh-node
PKG_VERSION:=1.2.0
PKG_RELEASE:=1

LUCI_TITLE:=LuCI support for AP + Mesh node deployment
LUCI_DESCRIPTION:= \
	Configure AP and Mesh backhaul (802.11s, batman-adv, mesh11sd) \
	with usteer smart steering. As controller, scan for child nodes \
	in first-use state and deploy the same wireless and mesh settings \
	to them automatically, each child gets its own IP and hostname.
LUCI_DEPENDS:=+mesh11sd +wpad-mbedtls +ip-full +kmod-nft-bridge +luci-ssl +luci-app-ttyd +luci-app-usteer \
			  +luci-proto-batman-adv +batctl-full +vxlan +luci-proto-vxlan +@BUSYBOX_DEFAULT_ARPING

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
