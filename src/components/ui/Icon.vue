<script setup lang="ts">
import { ICON_PATHS, type IconName } from "../../lib/modules/icons";

withDefaults(defineProps<{ name: IconName; size?: number; rotate?: number }>(), {
  size: 16,
  rotate: 0,
});
</script>

<template>
  <svg
    class="icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    :style="rotate ? { transform: `rotate(${rotate}deg)` } : undefined"
  >
    <path v-for="(path, index) in ICON_PATHS[name]" :key="index" :d="path" />
  </svg>
</template>

<style scoped>
.icon {
  display: block;
  flex-shrink: 0;
}
</style>
