<script setup>
import { onMounted, ref } from 'vue'

const hasPortrait = ref(true)
const hasVideo = ref(false)
const portraitUrl = '/images/owner.png'
const videoUrl = '/movie/campus-life.mp4'
// 上传项目后，在这里填入完整的 GitHub 仓库网址。
const githubRepositoryUrl = 'https://github.com/Lzao-o/web_homework'

onMounted(async () => {
  try {
    const response = await fetch(videoUrl, { method: 'HEAD' })
    hasVideo.value = response.ok && !!response.headers.get('content-type')?.startsWith('video/')
  } catch { hasVideo.value = false }
})
</script>

<template>
  <div class="page-head">
    <h1>站长简介</h1>
    <p>关于我爱上课和它的制作初衷。</p>
  </div>
  <section class="card about-card" aria-labelledby="about-owner">
    <div class="about-portrait">
      <img v-if="hasPortrait" :src="portraitUrl" alt="站长李泽皓的照片" width="1060" height="1484" @error="hasPortrait = false" />
      <span v-else>站长照片待添加</span>
    </div>
    <div class="about-text">
      <h2 id="about-owner">你好，我是李泽皓</h2>
      <p>我是李泽皓，山东师范大学计算机科学与技术专业的一名本科生。</p>
      <p>喜欢计算机，但并不打算将自己的世界局限于计算机。目前主要探索人工智能、计算机视觉与机器人技术，也热衷于算法竞赛、软件开发和各种有意思的技术实践。享受从一个模糊的想法出发，到亲手构建出完整系统的过程。</p>
      <p>技术之外，我对历史、经济、科学以及人类社会的运行规律同样感兴趣。我希望理解的不仅是程序如何运行，还有这个世界为何如此运转。</p>
      <p>我是一个有些理想主义、又不甘于按部就班的人。时常对自己的能力产生怀疑，也时常对未来抱有很大的期待。有时会因为一个问题折腾到深夜，有时也会思考自己所做的一切究竟有什么意义。</p>
      <p>不喜欢被既定的道路束缚，不愿过早地接受别人对自己的定义。希望拥有足够的知识、能力和勇气，去选择自己真正想要的生活。</p>
      <p>比起成为别人眼中优秀的人，我更希望成为一个思想独立、精神自由、有能力实现自己想法的人。</p>
      <p>人生尚在开篇，很多问题还没有答案。但我愿意用接下来的时间，亲自寻找这些答案。</p>
    </div>
  </section>
  <section class="card about-project" aria-labelledby="about-project">
    <div>
      <h2 id="about-project">GitHub 仓库</h2>
      <p>我爱上课的项目源码和运行说明。</p>
    </div>
    <a v-if="githubRepositoryUrl" class="btn btn-outline" :href="githubRepositoryUrl" target="_blank" rel="noopener">
      访问仓库 <span aria-hidden="true">↗</span>
    </a>
    <p v-else>仓库链接待补充</p>
  </section>
  <section v-if="hasVideo" class="card about-video">
    <h2>校园片段</h2>
    <video :src="videoUrl" controls preload="metadata" />
  </section>
</template>
