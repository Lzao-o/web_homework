<script setup>
import { onMounted, ref } from 'vue'

const hasPortrait = ref(true)
const hasVideo = ref(false)
const portraitUrl = '/images/owner.png'
const videoUrl = '/movie/campus-life.mp4'
// 上传项目后，在这里填入完整的 GitHub 仓库网址。
const githubRepositoryUrl = ''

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
    <p>关于课伴和它的制作初衷。</p>
  </div>
  <section class="card about-card" aria-labelledby="about-owner">
    <div class="about-portrait">
      <img v-if="hasPortrait" :src="portraitUrl" alt="站长李泽皓的照片" width="1060" height="1484" @error="hasPortrait = false" />
      <span v-else>站长照片待添加</span>
    </div>
    <div class="about-text">
      <h2 id="about-owner">你好，我是李泽皓</h2>
      <p>我想把每天要用的课表、容易忘的作业，还有值得记下的校园片段放在一个地方，于是有了这个网站。</p>
      <p>你可以给一周排好课，在任务里记下截止日期，也可以在一天结束时留下一张照片和几句话。</p>
      <RouterLink class="text-link" to="/">返回课伴首页</RouterLink>
    </div>
  </section>
  <section class="card about-project" aria-labelledby="about-project">
    <div>
      <h2 id="about-project">GitHub 仓库</h2>
      <p>课伴的项目源码和运行说明。</p>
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
