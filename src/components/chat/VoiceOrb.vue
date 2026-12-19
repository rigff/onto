<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";

import { createLiquidOrb, type LiquidOrb } from "../../lib/modules/liquid-orb";

const props = defineProps<{ level: number }>();

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
let orb: LiquidOrb | null = null;

onMounted(() => {
  if (canvas.value) {
    orb = createLiquidOrb(canvas.value);
    orb?.setLevel(props.level);
  }
});

watch(
  () => props.level,
  (value) => orb?.setLevel(value),
);

onBeforeUnmount(() => {
  orb?.destroy();
  orb = null;
});
</script>

<template>
  <canvas ref="canvas" class="voice-orb" aria-hidden="true" />
</template>

<style scoped>
.voice-orb {
  position: absolute;
  inset: -32px;
  z-index: 2;
  /* Свечение выходит далеко за кнопку: канвас заметно больше самой кнопки.
     Для replaced-элемента (canvas) inset не определяет размер - задаем явно. */
  width: calc(100% + 64px);
  height: calc(100% + 64px);
  pointer-events: none;
}
</style>
