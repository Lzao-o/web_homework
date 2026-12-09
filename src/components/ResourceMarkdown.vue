<script setup>
import { computed } from 'vue'
import MarkdownIt from 'markdown-it'

const props = defineProps({
  source: { type: String, required: true },
  assets: { type: Array, default: () => [] },
})
const emit = defineEmits(['zoom'])
const reader = new MarkdownIt({ html: false })
const escape = reader.utils.escapeHtml

function filePath(reference) {
  const path = reference.split(/[?#]/, 1)[0]
  try { return decodeURIComponent(path).normalize('NFC').replace(/^(?:\.\/)+/, '') }
  catch { return path }
}

function externalUrl(reference) {
  try {
    const url = new URL(reference)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

function uploadedMedia(reference, assets) {
  const name = filePath(reference).replaceAll('\\', '/').split('/').at(-1).toLowerCase()
  const matches = assets.filter(asset => asset.name?.normalize('NFC').toLowerCase() === name)
  const media = matches.length === 1 ? matches[0] : null
  // Only use the preview address produced by the upload API for local attachments.
  return media && /^\/api\/files\/[\w-]+\?preview=1$/.test(media.previewUrl) ? media : null
}

function mediaSource(reference, assets, defaultKind = '') {
  const remote = externalUrl(reference)
  if (!remote) {
    const media = uploadedMedia(reference, assets)
    return media ? { url: media.previewUrl, kind: media.kind } : null
  }
  const path = filePath(new URL(remote).pathname)
  const kind = /\.(mp4|webm)$/i.test(path) ? 'video' : /\.(jpe?g|png|webp|gif|avif|svg)$/i.test(path) ? 'image' : defaultKind
  return kind ? { url: remote, kind } : null
}

function mediaMarkup(media, reference, label) {
  if (!media) return `<span class="md-missing">找不到媒体：${escape(label || filePath(reference))}</span>`
  const url = escape(media.url)
  const title = escape(label || (media.kind === 'video' ? '视频' : '图片'))
  if (media.kind === 'video') {
    return `<video class="md-video" src="${url}" aria-label="${title}" controls playsinline preload="metadata"></video>`
  }
  return `<button class="md-photo" type="button" aria-label="放大图片：${title}" data-image-src="${url}"><img src="${url}" alt="${title}" loading="lazy" referrerpolicy="no-referrer"></button>`
}

reader.renderer.rules.image = (tokens, index, options, context, renderer) => {
  const token = tokens[index]
  const reference = token.attrGet('src') || ''
  const label = renderer.renderInlineAsText(token.children || [], options, context)
  return mediaMarkup(mediaSource(reference, context.assets, 'image'), reference, label)
}

// Turn a link to an attached image or a direct MP4 / WebM URL into a player or clickable image.
reader.core.ruler.after('inline', 'resource_media', state => {
  for (const block of state.tokens) {
    const tokens = block.children
    if (!tokens) continue
    const output = []
    for (let index = 0; index < tokens.length; index++) {
      const link = tokens[index]
      if (link.type !== 'link_open') {
        output.push(link)
        continue
      }
      const reference = link.attrGet('href') || ''
      const media = mediaSource(reference, state.env.assets)
      if (media) {
        let end = index + 1
        while (end < tokens.length && tokens[end].type !== 'link_close') end++
        if (end < tokens.length) {
          const label = tokens.slice(index + 1, end).filter(token => token.type === 'text').map(token => token.content).join('')
          const replacement = new state.Token('resource_media', '', 0)
          replacement.meta = { media, reference, label }
          output.push(replacement)
          index = end
          continue
        }
      } else if (externalUrl(reference)) {
        link.attrSet('target', '_blank')
        link.attrSet('rel', 'noopener noreferrer')
      }
      output.push(link)
    }
    block.children = output
  }
})

reader.renderer.rules.resource_media = (tokens, index) => {
  const { media, reference, label } = tokens[index].meta
  return mediaMarkup(media, reference, label)
}

const content = computed(() => reader.render(props.source, { assets: props.assets }))

function zoomImage(event) {
  const button = event.target.closest?.('button[data-image-src]')
  if (button) emit('zoom', { url: button.dataset.imageSrc, alt: button.querySelector('img')?.alt || '图片' })
}
</script>

<template>
  <div class="markdown-content" v-html="content" @click="zoomImage"></div>
</template>

<style scoped>
.markdown-content { min-width: 0; color: #233e55; overflow-wrap: anywhere; line-height: 1.7; }
.markdown-content :deep(> * + *) { margin-top: 14px; }
.markdown-content :deep(h1) { font-size: 1.45rem; }
.markdown-content :deep(h2) { font-size: 1.22rem; }
.markdown-content :deep(h3) { font-size: 1.05rem; }
.markdown-content :deep(a) { color: #215d97; text-decoration: underline; text-underline-offset: 3px; }
.markdown-content :deep(ul), .markdown-content :deep(ol) { padding-left: 1.5rem; }
.markdown-content :deep(blockquote) { border-left: 3px solid #b2d0ed; margin-inline: 0; padding-left: 12px; color: #47627b; }
.markdown-content :deep(code) { background: #edf5fc; border-radius: 4px; padding: 2px 4px; }
.markdown-content :deep(pre) { max-width: 100%; overflow: auto; border-radius: 8px; background: #edf5fc; padding: 12px; }
.markdown-content :deep(pre code) { background: none; padding: 0; }
.markdown-content :deep(table) { display: block; max-width: 100%; overflow: auto; border-collapse: collapse; }
.markdown-content :deep(th), .markdown-content :deep(td) { padding: 7px 10px; border: 1px solid #dce9f6; }
.markdown-content :deep(th) { background: #edf5fc; }
.markdown-content :deep(.md-photo) { display: inline-block; max-width: 100%; background: #edf5fc; border: 0; border-radius: 10px; padding: 0; margin: .25rem 0; overflow: hidden; cursor: zoom-in; vertical-align: middle; }
.markdown-content :deep(.md-photo img) { display: block; max-height: 360px; max-width: 100%; object-fit: contain; }
.markdown-content :deep(.md-video) { display: block; width: min(100%, 560px); max-height: 360px; background: #122236; margin: .35rem 0; border-radius: 10px; }
.markdown-content :deep(.md-missing) { color: #596f84; font-size: .9rem; }
</style>
