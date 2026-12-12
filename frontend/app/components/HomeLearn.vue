<template>
  <div class="w-full min-w-0 max-w-5xl z-10 flex flex-col mt-6 mb-10 gap-5">
    <!-- Header -->
    <header class="min-w-0 mb-3">
      <h1 class="text-2xl font-bold tracking-tight text-white mb-0.5">Learn</h1>
      <p class="text-slate-400 text-xs leading-relaxed">
        Tutorials and walkthroughs to get the most out of Yonru Clip.
      </p>
    </header>

    <!-- TODO: Replace placeholder with embedded YouTube video tutorial cards when tutorial links are ready -->
    <section
      aria-labelledby="learn-coming-soon-heading"
      class="bg-surface-panel border border-surface-border p-8 sm:p-12 min-h-[360px] flex flex-col items-center justify-center text-center"
    >
      <div
        class="w-12 h-12 bg-surface-dark border border-surface-border flex items-center justify-center mb-3 text-slate-400"
      >
        <Icon name="lucide:circle-play" class="text-xl" aria-hidden="true" />
      </div>
      <h2
        id="learn-coming-soon-heading"
        class="text-white font-bold text-sm mb-1"
      >
        Coming soon
      </h2>
      <p class="text-slate-400 text-xs max-w-sm leading-relaxed">
        Playable video tutorials covering hook discovery, subtitle styling, and
        multi-track editing are on the way.
      </p>
    </section>
  </div>
</template>

<script setup lang="ts"></script>
