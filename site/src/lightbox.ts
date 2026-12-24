import PhotoSwipeLightbox from "photoswipe/lightbox"
import "photoswipe/style.css"

const zh = document.documentElement.lang.toLowerCase().startsWith("zh")

new PhotoSwipeLightbox({
  gallery: "a.zoom",
  secondaryZoomLevel: 2,
  maxZoomLevel: 4,
  bgOpacity: 0.9,
  closeTitle: zh ? "关闭" : "Close",
  zoomTitle: zh ? "缩放" : "Zoom",
  pswpModule: () => import("photoswipe"),
}).init()
