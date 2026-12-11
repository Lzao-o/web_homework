import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import HomeView from './views/HomeView.vue'
import ScheduleView from './views/ScheduleView.vue'
import TasksView from './views/TasksView.vue'
import JournalView from './views/JournalView.vue'
import ResourcesView from './views/ResourcesView.vue'
import AboutView from './views/AboutView.vue'
import './style.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView },
    { path: '/schedule', component: ScheduleView, meta: { title: '我的课表' } },
    { path: '/tasks', component: TasksView, meta: { title: '任务计划' } },
    { path: '/journal', component: JournalView, meta: { title: '生活手账' } },
    { path: '/resources', component: ResourcesView, meta: { title: '学习资料' } },
    { path: '/about', component: AboutView, meta: { title: '站长简介' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

router.afterEach(to => {
  document.title = to.meta.title ? `${to.meta.title} · 我爱上课` : '我爱上课 · 校园生活助手'
})

createApp(App).use(router).mount('#app')
