<template>
  <div class="max-w-3xl mx-auto px-6 py-12 theme-text">
    <h1 class="text-4xl font-extrabold mb-4 theme-text">
      {{ $t("claimProfile.title") }}
    </h1>
    <p class="mb-8 leading-relaxed theme-text-secondary">{{ $t("claimProfile.intro") }}</p>

    <section class="mb-10" aria-labelledby="claim-benefits">
      <h2 id="claim-benefits" class="text-2xl font-bold mb-4 theme-text">
        {{ $t("claimProfile.benefitsTitle") }}
      </h2>
      <ul class="list-disc pl-6 space-y-2 theme-text-secondary">
        <li v-for="benefit in benefits" :key="benefit">{{ $t(benefit) }}</li>
      </ul>
    </section>

    <section class="mb-10" aria-labelledby="claim-steps">
      <h2 id="claim-steps" class="text-2xl font-bold mb-4 theme-text">
        {{ $t("claimProfile.stepsTitle") }}
      </h2>
      <ol class="space-y-6">
        <li class="flex gap-4">
          <span
            class="theme-primary-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold"
            >1</span
          >
          <div>
            <h3 class="font-semibold theme-text">{{ $t("claimProfile.step1Title") }}</h3>
            <p class="theme-text-secondary leading-relaxed">
              {{ $t("claimProfile.step1Body") }}
              <NuxtLink :to="localePath('/register')" class="theme-primary-text hover:underline">{{
                $t("claimProfile.createAccount")
              }}</NuxtLink>
            </p>
          </div>
        </li>
        <li class="flex gap-4">
          <span
            class="theme-primary-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold"
            >2</span
          >
          <div>
            <h3 class="font-semibold theme-text">{{ $t("claimProfile.step2Title") }}</h3>
            <p class="theme-text-secondary leading-relaxed">
              {{ $t("claimProfile.step2Body") }}
              <NuxtLink
                :to="localePath('/voice-actors')"
                class="theme-primary-text hover:underline"
                >{{ $t("claimProfile.findProfile") }}</NuxtLink
              >
            </p>
            <p v-if="profileUrl" class="mt-2 text-sm theme-text-muted break-all">
              {{ $t("claimProfile.yourProfile") }}
              <a :href="profileUrl" class="theme-primary-text hover:underline">{{ profileUrl }}</a>
            </p>
          </div>
        </li>
        <li class="flex gap-4">
          <span
            class="theme-primary-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold"
            >3</span
          >
          <div class="min-w-0">
            <h3 class="font-semibold theme-text">{{ $t("claimProfile.step3Title") }}</h3>
            <p class="theme-text-secondary leading-relaxed">
              {{ $t("claimProfile.step3Body") }}
            </p>
            <div class="mt-4 flex flex-wrap gap-3">
              <a
                v-for="network in verificationNetworks"
                :key="network.name"
                :href="network.href"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold theme-primary-bg hover:bg-[var(--app-color-primary-hover)] transition-colors"
              >
                <component :is="network.icon" :size="18" aria-hidden="true" />
                <span>{{ network.label }}</span>
              </a>
            </div>
            <p class="mt-5 text-sm font-semibold theme-text">
              {{ $t("claimProfile.messageTitle") }}
            </p>
            <pre
              class="mt-2 whitespace-pre-wrap break-words rounded-xl border theme-border theme-input p-4 text-sm theme-text"
              data-testid="claim-message"
              >{{ message }}</pre>
            <button
              type="button"
              class="mt-2 text-sm theme-primary-text hover:underline cursor-pointer"
              @click="copyMessage"
            >
              {{ copied ? $t("claimProfile.copied") : $t("claimProfile.copyMessage") }}
            </button>
          </div>
        </li>
        <li class="flex gap-4">
          <span
            class="theme-primary-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold"
            >4</span
          >
          <div>
            <h3 class="font-semibold theme-text">{{ $t("claimProfile.step4Title") }}</h3>
            <p class="theme-text-secondary leading-relaxed">{{ $t("claimProfile.step4Body") }}</p>
          </div>
        </li>
      </ol>
    </section>

    <section class="mb-10 space-y-6" aria-labelledby="claim-no-socials">
      <div>
        <h2 id="claim-no-socials" class="text-xl font-bold mb-3 theme-text">
          {{ $t("claimProfile.noSocialsTitle") }}
        </h2>
        <p class="theme-text-secondary leading-relaxed">
          {{ $t("claimProfile.noSocialsBody") }}
          <a
            :href="DUBBINGBASE_SOCIALS.email"
            class="theme-primary-text hover:underline"
            data-testid="claim-email-fallback"
            >contact@dubbingbase.com</a
          >
        </p>
      </div>
      <div>
        <h2 class="text-xl font-bold mb-3 theme-text">{{ $t("claimProfile.managerTitle") }}</h2>
        <p class="theme-text-secondary leading-relaxed">{{ $t("claimProfile.managerBody") }}</p>
      </div>
    </section>

    <section
      class="mb-10 rounded-2xl border theme-border theme-surface p-6"
      aria-labelledby="claim-safety"
    >
      <h2 id="claim-safety" class="text-xl font-bold mb-3 theme-text">
        {{ $t("claimProfile.safetyTitle") }}
      </h2>
      <ul class="list-disc pl-6 space-y-2 theme-text-secondary">
        <li v-for="item in safety" :key="item">{{ $t(item) }}</li>
      </ul>
    </section>

    <section aria-labelledby="claim-questions">
      <h2 id="claim-questions" class="text-xl font-bold mb-3 theme-text">
        {{ $t("claimProfile.questionsTitle") }}
      </h2>
      <p class="theme-text-secondary leading-relaxed">
        {{ $t("claimProfile.questionsBody") }}
        <a :href="DUBBINGBASE_SOCIALS.email" class="theme-primary-text hover:underline"
          >contact@dubbingbase.com</a
        >
        ·
        <a
          :href="DUBBINGBASE_SOCIALS.discord"
          target="_blank"
          rel="noopener noreferrer"
          class="theme-primary-text hover:underline"
          >Discord</a
        >
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { InstagramIcon, TwitterIcon } from "lucide-vue-next";
import { DUBBINGBASE_SOCIALS } from "~/utils/social-links";

const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const siteUrl = useSiteConfig().url;

const benefits = [
  "claimProfile.benefitProfile",
  "claimProfile.benefitPicture",
  "claimProfile.benefitCredits",
  "claimProfile.benefitBadge",
] as const;

const safety = [
  "claimProfile.safetyPassword",
  "claimProfile.safetyOnlyOfficial",
  "claimProfile.safetyRevoke",
] as const;

// Writing from one of these accounts is the proof of identity; the account must be the voice
// actor's own, verified by the network or linked from their agency, website or IMDb page.
const verificationNetworks = [
  { name: "x", label: "X", href: DUBBINGBASE_SOCIALS.x, icon: TwitterIcon },
  {
    name: "instagram",
    label: "Instagram",
    href: DUBBINGBASE_SOCIALS.instagram,
    icon: InstagramIcon,
  },
] as const;

// `?voice_actor=123` comes from the claim block on a voice actor page and fills in the profile.
const voiceActorId = computed(() => {
  const raw = route.query.voice_actor;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
});
const profileUrl = computed(() =>
  voiceActorId.value === null
    ? null
    : new URL(localePath(`/voice-actor/${voiceActorId.value}`), siteUrl).href,
);

const message = computed(() =>
  t("claimProfile.messageTemplate", {
    profile: profileUrl.value ?? t("claimProfile.messageProfilePlaceholder"),
    email: t("claimProfile.messageEmailPlaceholder"),
  }),
);

const copied = ref(false);
async function copyMessage(): Promise<void> {
  try {
    await navigator.clipboard.writeText(message.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch {
    // Clipboard access can be refused; the message stays selectable on the page.
  }
}

useHead({
  title: computed(() => t("claimProfile.metaTitle")),
  meta: [{ name: "description", content: computed(() => t("claimProfile.metaDescription")) }],
});
</script>
