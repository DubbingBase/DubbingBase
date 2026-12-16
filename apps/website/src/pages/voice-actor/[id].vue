<template>
  <div class="min-h-screen">
    <PersonSkeleton v-if="(pending || loading) && !voiceActor" />

    <PersonDetailsLayout
      v-else-if="voiceActor"
      :name="voiceActor.firstname + ' ' + voiceActor.lastname"
      :profile-url="mediaImage(profilePicture, { storageBucket: 'voice_actor_profile_pictures' })"
      :backdrop-url="
        mediaImage(backdropPath, { tmdbSize: 'original', igdbSize: 'screenshot_huge' })
      "
      :loading="false"
    >
      <template v-if="!claimed" #hero-top-right>
        <!-- Same for every visitor, so the cached page stays identical: it only asks who owns the page. -->
        <NuxtLink
          :to="localePath({ path: '/claim-profile', query: { voice_actor: voiceActorId } })"
          :title="`${$t('claimProfile.blockTitle', { name: voiceActorDisplayName })} ${$t('claimProfile.blockBody')}`"
          class="inline-flex items-center gap-1.5 rounded-full border theme-border-subtle theme-border theme-surface-overlay backdrop-blur-md px-3.5 py-2 text-xs sm:text-sm font-medium theme-text shadow-md transition-colors theme-hover-surface-muted theme-hover-primary-text"
          data-testid="claim-profile-block"
        >
          <BadgeCheckIcon class="w-4 h-4 theme-primary-text shrink-0" aria-hidden="true" />
          <span>{{ $t("claimProfile.blockCta") }}</span>
        </NuxtLink>
      </template>

      <template #metadata>
        <span
          v-if="claimed"
          :title="$t('claimProfile.verifiedBadgeTitle')"
          class="theme-status-success theme-status-success-text inline-flex items-center gap-1.5 font-medium text-sm md:text-base px-3 py-1.5 rounded-lg"
          data-testid="verified-profile-badge"
        >
          <BadgeCheckIcon class="w-4 h-4" aria-hidden="true" />
          {{ $t("claimProfile.verifiedBadge") }}
        </span>
        <span
          v-if="voiceActor.nationality"
          class="theme-text font-medium text-sm md:text-base theme-surface-overlay backdrop-blur-md px-3 py-1.5 rounded-lg"
        >
          {{ voiceActor.nationality }}
        </span>
        <span
          v-if="voiceActor.date_of_birth"
          class="theme-text font-medium text-sm md:text-base theme-surface-overlay backdrop-blur-md px-3 py-1.5 rounded-lg"
          >{{ $t("common.born", { year: voiceActor.date_of_birth.split("-")[0] }) }}
        </span>
        <span
          v-if="voiceActor.years_active"
          class="theme-text font-medium text-sm md:text-base theme-surface-overlay backdrop-blur-md px-3 py-1.5 rounded-lg"
          >{{ $t("voiceActor.active", { years: voiceActor.years_active }) }}
        </span>
      </template>

      <template #biography>
        <p v-if="pictureCredit" class="-mt-4 mb-6 text-xs theme-text-muted">
          {{ $t("voiceActorEdit.photoCredit") }}:
          <a
            v-if="pictureCredit.sourceUrl"
            :href="pictureCredit.sourceUrl"
            target="_blank"
            rel="noopener noreferrer nofollow"
            class="underline theme-hover-text"
            >{{ pictureCredit.author }}</a
          ><span v-else>{{ pictureCredit.author }}</span>
          ·
          <a
            v-if="pictureCredit.licenseUrl"
            :href="pictureCredit.licenseUrl"
            target="_blank"
            rel="noopener noreferrer license"
            class="underline theme-hover-text"
            >{{ pictureCredit.licenseLabel }}</a
          ><span v-else>{{ pictureCredit.licenseLabel }}</span>
        </p>
        <div class="mb-12 max-w-4xl" v-if="voiceActor.bio">
          <section>
            <h2 class="text-2xl font-bold mb-4">
              {{ $t("profile.biography") }}
            </h2>
            <p class="theme-text-secondary leading-relaxed text-lg whitespace-pre-wrap">
              {{ voiceActor.bio }}
            </p>
          </section>
        </div>
      </template>

      <template #actions>
        <!-- Completeness Score -->
        <div v-if="user" class="flex items-center gap-4">
          <div class="relative w-8 h-8 flex-shrink-0">
            <svg class="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
              <path
                class="theme-text-muted"
                stroke-width="3"
                stroke="currentColor"
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
              <path
                class="theme-status-success-text transition-all duration-1000 ease-out"
                :stroke-dasharray="`${completenessScore}, 100`"
                stroke-width="3"
                stroke-linecap="round"
                stroke-currentColor
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
            </svg>
            <div
              class="absolute inset-0 flex items-center justify-center text-[9px] font-bold theme-text"
            >
              {{ completenessScore }}%
            </div>
          </div>
        </div>

        <LazyEntityHistory
          hydrate-on-visible
          type="voice_actor"
          :entity-id="voiceActorId"
          :entity-name="voiceActorDisplayName"
          @reverted="onHistoryReverted"
        />

        <DetailsEditLink
          v-if="user"
          :to="localePath(`/voice-actor/${voiceActorId}/edit`)"
          :label="$t('common.edit')"
        />

        <DetailsReportButton @click="openReportModal" />
      </template>

      <template #content>
        <!-- Studios -->
        <div v-if="workedStudios.length > 0" class="mb-12 max-w-4xl">
          <section>
            <h2 class="text-2xl font-bold mb-4">{{ $t("footer.studios") }}</h2>
            <div class="flex flex-wrap gap-4">
              <NuxtLink
                v-for="studio in workedStudios"
                :key="studio.id"
                :to="localePath(`/studio/${studio.id}`)"
                class="flex items-center gap-3 theme-surface border theme-border-subtle theme-border rounded-xl p-3 theme-hover-primary-border transition-colors shadow-sm"
              >
                <div
                  v-if="studio.logo_url"
                  class="w-10 h-10 bg-white rounded-lg flex items-center justify-center p-1 shrink-0 overflow-hidden"
                >
                  <NuxtImg
                    :src="mediaImage(studio.logo_url, { storageBucket: 'studio_logos' })"
                    :alt="studio.name"
                    decoding="async"
                    loading="lazy"
                    class="max-w-full max-h-full object-contain"
                  />
                </div>
                <div
                  v-else
                  class="w-10 h-10 theme-surface-raised theme-surface-muted rounded-lg flex items-center justify-center shrink-0"
                >
                  <span class="theme-text-muted font-bold">{{
                    studio.name?.charAt(0)?.toUpperCase() || ""
                  }}</span>
                </div>
                <span class="font-semibold theme-text">{{ studio.name }}</span>
              </NuxtLink>
            </div>
          </section>
        </div>

        <!-- Filmography -->
        <section id="voice-actor-works-results" class="scroll-mt-20">
          <div class="flex flex-col mb-6 gap-4">
            <div class="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
              <div>
                <h2 class="text-2xl font-bold">
                  {{ $t("voiceActor.filmography") }}
                </h2>
              </div>

              <div class="flex flex-wrap gap-4 items-center">
                <div class="relative w-full sm:w-64">
                  <SearchIcon
                    class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 theme-text-muted"
                  />
                  <input
                    v-model="searchInput"
                    type="search"
                    :placeholder="$t('voiceActor.searchPlaceholder')"
                    :aria-label="$t('voiceActor.searchPlaceholder')"
                    class="w-full theme-input border theme-border-subtle theme-border rounded-xl pl-10 pr-4 py-2 text-sm theme-focus transition-all theme-text"
                  />
                </div>

                <!-- Display Mode Toggle -->
                <div
                  class="flex theme-surface-raised theme-input rounded-lg p-1 border theme-border-subtle theme-border"
                >
                  <button
                    type="button"
                    @click="displayMode = 'grouped'"
                    :class="[
                      'px-4 py-1.5 rounded-md text-sm font-medium transition cursor-pointer',
                      displayMode === 'grouped'
                        ? 'theme-surface-muted theme-text shadow-sm'
                        : 'theme-text-muted theme-hover-text',
                    ]"
                  >
                    {{ $t("voiceActor.grouped") }}
                  </button>
                  <button
                    type="button"
                    @click="displayMode = 'list'"
                    :class="[
                      'px-4 py-1.5 rounded-md text-sm font-medium transition cursor-pointer',
                      displayMode === 'list'
                        ? 'theme-surface-muted theme-text shadow-sm'
                        : 'theme-text-muted theme-hover-text',
                    ]"
                  >
                    {{ $t("voiceActor.list") }}
                  </button>
                </div>

                <!-- Sort Dropdown -->
                <select
                  v-model="sortMode"
                  :aria-label="$t('common.sort')"
                  class="theme-input border theme-border-subtle theme-border theme-text text-sm rounded-xl theme-focus block h-10 pl-3 pr-8 cursor-pointer"
                >
                  <option value="popular">
                    {{ $t("voiceActor.mostPopular") }}
                  </option>
                  <option value="newest">
                    {{ $t("voiceActor.newestFirst") }}
                  </option>
                  <option value="oldest">
                    {{ $t("voiceActor.oldestFirst") }}
                  </option>
                </select>
              </div>
            </div>

            <!-- Category Tabs Bar (Below search, applies to all works) -->
            <div
              v-if="categoryTabs.length > 1"
              class="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-none"
            >
              <button
                v-for="tab in categoryTabs"
                :key="tab.id"
                type="button"
                @click="activeTab = tab.id"
                class="flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium transition-all shrink-0 cursor-pointer border"
                :class="[
                  activeTab === tab.id
                    ? 'theme-selected shadow-xs font-semibold'
                    : 'theme-input theme-text-secondary theme-text-muted theme-border-subtle theme-border theme-hover-text theme-hover-border-strong',
                ]"
              >
                <component :is="tab.icon" class="w-4 h-4 shrink-0" />
                <span>{{ tab.label }}</span>
                <span
                  class="text-xs px-1.5 py-0.5 rounded-full font-medium transition-colors"
                  :class="[
                    activeTab === tab.id
                      ? 'bg-cyan-500/20 text-cyan-700 theme-primary-text'
                      : 'theme-surface-raised theme-surface-muted theme-text-muted',
                  ]"
                >
                  {{ tab.count }}
                </span>
              </button>
            </div>
          </div>

          <div
            v-if="worksTotal === 0"
            class="theme-text-muted text-center py-12 theme-input rounded-2xl border theme-border-subtle theme-border"
          >
            {{ worksLoading ? $t("voiceActor.loadingWorks") : $t("voiceActor.noWorksFound") }}
          </div>

          <template v-if="displayMode === 'list'">
            <ProgressiveResponsiveGrid
              :key="`${searchQuery}|${activeTab}|${sortMode}`"
              :items="worksItems"
              :total-items="worksTotal"
              :batch-size="VOICE_ACTOR_WORKS_BATCH_SIZE"
              grid-class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3"
              :item-key="(item) => item.work.id"
              @show-more="showMoreWorks"
            >
              <template #default="{ item }">
                <div
                  :key="item.work.id"
                  :ref="observeCharacterImages([characterRequest(item)])"
                  class="theme-input border theme-border-subtle theme-border rounded-xl p-3 shadow-sm transition-colors theme-hover-border block group"
                >
                  <div class="flex flex-col sm:grid sm:grid-cols-3 gap-4 h-full">
                    <!-- Column 1: Media -->
                    <NuxtLink
                      :to="
                        localePath(
                          getMediaLink(item.work.dubbing_projects?.content_type, item.media.id),
                        )
                      "
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start cursor-pointer"
                    >
                      <div
                        class="w-16 sm:w-full aspect-[2/3] rounded-xl overflow-hidden theme-surface-raised theme-surface-muted sm:mb-3 flex-shrink-0"
                      >
                        <NuxtImg
                          format="webp"
                          decoding="async"
                          loading="lazy"
                          v-if="item.media.poster_path"
                          :src="
                            resolveImageUrl(
                              item.media.poster_path,
                              item.work.dubbing_projects?.content_type,
                            )
                          "
                          :alt="getMediaTitle(item.media)"
                          class="w-full h-full object-cover transition-transform duration-300"
                        />
                        <div
                          v-else
                          class="w-full h-full flex items-center justify-center theme-text-muted"
                        >
                          <ClapperboardIcon class="w-6 h-6 sm:w-8 sm:h-8 opacity-20" />
                        </div>
                      </div>
                      <div class="flex flex-col min-w-0 flex-1">
                        <span
                          class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                          >{{ item.sortDate ? item.sortDate.split("-")[0] : "" }}</span
                        >
                        <span
                          class="font-bold text-sm theme-text leading-tight line-clamp-2"
                          :title="getMediaTitle(item.media)"
                          >{{ getMediaTitle(item.media) }}</span
                        >
                        <div
                          v-if="item.work.dubbing_projects?.studios"
                          class="mt-1 flex min-w-0 overflow-hidden"
                        >
                          <span
                            class="text-[9px] px-1.5 py-0.5 theme-surface-raised theme-surface-muted theme-text-secondary rounded-md font-medium border theme-border-subtle theme-border truncate min-w-0"
                            :title="item.work.dubbing_projects.studios.name"
                          >
                            {{ item.work.dubbing_projects.studios.name }}
                          </span>
                        </div>
                      </div>
                    </NuxtLink>

                    <!-- Column 2: Original Actor -->
                    <NuxtLink
                      v-if="item.data.actor && item.data.actor.id > 0"
                      :to="localePath(`/actor/${item.data.actor.id}`)"
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-3 sm:pt-0 cursor-pointer"
                    >
                      <PortraitFrame
                        class="w-16 sm:w-full sm:mb-3"
                        :src="
                          item.data.actor.profile_picture
                            ? resolveImageUrl(item.data.actor.profile_picture)
                            : null
                        "
                        :name="item.data.actor.name"
                      />
                      <div class="flex flex-col min-w-0 flex-1">
                        <span
                          class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                          >{{ $t("details.voicedBy") }}</span
                        >
                        <span
                          class="font-medium text-sm theme-text-secondary leading-tight line-clamp-2"
                          >{{ item.data.actor.name }}</span
                        >
                      </div>
                    </NuxtLink>
                    <div
                      v-else
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-3 sm:pt-0"
                    >
                      <PortraitFrame class="w-16 sm:w-full sm:mb-3" />
                      <div class="flex flex-col min-w-0 flex-1">
                        <span
                          class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                          >{{ $t("details.voicedBy") }}</span
                        >
                        <span
                          class="font-medium text-sm theme-text-secondary leading-tight line-clamp-2"
                          >{{ $t("voiceActor.unknownActor") }}</span
                        >
                      </div>
                    </div>

                    <!-- Column 3: Character -->
                    <div
                      class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-3 sm:pt-0"
                    >
                      <PortraitFrame
                        class="w-16 sm:w-full sm:mb-3"
                        :src="imageFor(characterRequest(item))?.src"
                        :image-source="imageFor(characterRequest(item))?.source"
                        :name="item.data.character"
                        :alt="item.data.character || ''"
                        @error="reportImageError(characterRequest(item))"
                      >
                        <div
                          v-if="showPerformanceBadge(item.work.performance)"
                          class="absolute bottom-1 left-1 right-1 flex justify-center"
                        >
                          <span
                            class="bg-black/70 backdrop-blur text-white text-[9px] px-2 py-0.5 rounded-full truncate max-w-full font-medium"
                          >
                            {{
                              $te(`performance.${item.work.performance}`)
                                ? $t(`performance.${item.work.performance}`)
                                : item.work.performance
                            }}
                          </span>
                        </div>
                      </PortraitFrame>
                      <div class="flex flex-col min-w-0 flex-1">
                        <span
                          class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                          >{{ $t("details.as") }}</span
                        >
                        <span
                          class="font-medium text-sm theme-text-secondary leading-tight line-clamp-2"
                          >{{ item.data.character || "Unknown" }}</span
                        >
                        <CreditStatusBadge
                          class="mt-1 self-start"
                          :status="item.work.reviewed_status"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </template>
            </ProgressiveResponsiveGrid>
          </template>
          <template v-else>
            <div class="space-y-10">
              <div
                v-for="group in groupedWorks"
                :key="group.key"
                data-testid="voice-actor-group"
                class="space-y-4"
              >
                <!-- Actor Group Header -->
                <NuxtLink
                  v-if="group.actorId !== null && group.actorId > 0"
                  :to="localePath(`/actor/${group.actorId}`)"
                  class="sticky top-[68px] z-20 flex items-center gap-3.5 rounded-xl border theme-border-subtle theme-border theme-surface-overlay backdrop-blur theme-hover-surface-muted px-3.5 py-2.5 shadow-sm transition-colors cursor-pointer group"
                >
                  <div
                    class="w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full overflow-hidden theme-surface-raised theme-input shadow-sm border theme-border-subtle theme-border"
                  >
                    <NuxtImg
                      format="webp"
                      decoding="async"
                      loading="lazy"
                      v-if="group.actor.profile_picture"
                      :src="resolveImageUrl(group.actor.profile_picture)"
                      :alt="group.actor.name || $t('voiceActor.unknownActor')"
                      class="object-cover w-full h-full"
                    />
                    <PortraitPlaceholder v-else compact :name="group.actor.name" />
                  </div>
                  <div class="min-w-0">
                    <h3
                      class="text-lg sm:text-xl font-bold theme-text truncate group-hover:underline"
                    >
                      {{ group.actor.name || $t("voiceActor.unknownActor") }}
                    </h3>
                    <p class="text-xs sm:text-sm theme-text-muted">
                      {{ $t("common.works", { count: group.worksCount }) }}
                    </p>
                  </div>
                </NuxtLink>
                <div
                  v-else
                  class="sticky top-[68px] z-20 flex items-center gap-3.5 rounded-xl border theme-border-subtle theme-border theme-surface-overlay backdrop-blur px-3.5 py-2.5 shadow-sm"
                >
                  <div
                    class="w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full overflow-hidden theme-surface-raised theme-input shadow-sm border theme-border-subtle theme-border"
                  >
                    <NuxtImg
                      format="webp"
                      decoding="async"
                      loading="lazy"
                      v-if="group.actor.profile_picture"
                      :src="resolveImageUrl(group.actor.profile_picture)"
                      :alt="group.actor.name || $t('voiceActor.unknownActor')"
                      class="object-cover w-full h-full"
                    />
                    <PortraitPlaceholder v-else compact :name="group.actor.name" />
                  </div>
                  <div class="min-w-0">
                    <h3 class="text-lg sm:text-xl font-bold theme-text truncate">
                      {{ group.actor.name || $t("voiceActor.unknownActor") }}
                    </h3>
                    <p class="text-xs sm:text-sm theme-text-muted">
                      {{ $t("common.works", { count: group.worksCount }) }}
                    </p>
                  </div>
                </div>

                <!-- Actor Works Grid -->
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                  <div
                    v-for="item in group.works"
                    :key="item.work.id"
                    :ref="observeCharacterImages([characterRequest(item)])"
                    class="theme-input border theme-border-subtle theme-border rounded-xl p-3 shadow-sm transition-colors theme-hover-border block group"
                  >
                    <div class="flex flex-col sm:grid sm:grid-cols-2 gap-4 h-full">
                      <!-- Column 1: Media -->
                      <NuxtLink
                        :to="
                          localePath(
                            getMediaLink(item.work.dubbing_projects?.content_type, item.media.id),
                          )
                        "
                        class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start cursor-pointer"
                      >
                        <div
                          class="w-16 sm:w-full aspect-[2/3] rounded-xl overflow-hidden theme-surface-raised theme-surface-muted sm:mb-3 flex-shrink-0"
                        >
                          <NuxtImg
                            format="webp"
                            decoding="async"
                            loading="lazy"
                            v-if="item.media.poster_path"
                            :src="
                              resolveImageUrl(
                                item.media.poster_path,
                                item.work.dubbing_projects?.content_type,
                              )
                            "
                            :alt="getMediaTitle(item.media)"
                            class="w-full h-full object-cover transition-transform duration-300"
                          />
                          <div
                            v-else
                            class="w-full h-full flex items-center justify-center theme-text-muted"
                          >
                            <ClapperboardIcon class="w-6 h-6 opacity-20" />
                          </div>
                        </div>
                        <div class="flex flex-col min-w-0 flex-1">
                          <span
                            class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                            >{{ item.sortDate ? item.sortDate.split("-")[0] : "" }}</span
                          >
                          <span
                            class="font-bold text-sm theme-text leading-tight line-clamp-2"
                            :title="getMediaTitle(item.media)"
                            >{{ getMediaTitle(item.media) }}</span
                          >
                          <div
                            v-if="item.work.dubbing_projects?.studios"
                            class="mt-1 flex min-w-0 overflow-hidden"
                          >
                            <span
                              class="text-[9px] px-1.5 py-0.5 theme-surface-raised theme-surface-muted theme-text-secondary rounded-md font-medium border theme-border-subtle theme-border truncate min-w-0"
                              :title="item.work.dubbing_projects.studios.name"
                            >
                              {{ item.work.dubbing_projects.studios.name }}
                            </span>
                          </div>
                        </div>
                      </NuxtLink>

                      <!-- Column 2: Original Actor / Character -->
                      <div
                        class="flex flex-row sm:flex-col min-w-0 gap-4 sm:gap-0 items-center sm:items-start border-t theme-border-subtle theme-border sm:border-t-0 pt-3 sm:pt-0"
                      >
                        <PortraitFrame
                          class="w-16 sm:w-full sm:mb-3"
                          :src="imageFor(characterRequest(item))?.src"
                          :image-source="imageFor(characterRequest(item))?.source"
                          :name="item.data.character"
                          :alt="item.data.character || ''"
                          @error="reportImageError(characterRequest(item))"
                        >
                          <div
                            v-if="showPerformanceBadge(item.work.performance)"
                            class="absolute bottom-1 left-1 right-1 flex justify-center"
                          >
                            <span
                              class="bg-black/70 backdrop-blur text-white text-[9px] px-2 py-0.5 rounded-full truncate max-w-full font-medium inline-block min-w-0"
                            >
                              {{
                                $te(`performance.${item.work.performance}`)
                                  ? $t(`performance.${item.work.performance}`)
                                  : item.work.performance
                              }}
                            </span>
                          </div>
                        </PortraitFrame>
                        <div class="flex flex-col min-w-0 flex-1">
                          <span
                            class="text-[10px] theme-text-muted font-semibold uppercase tracking-wider mb-0.5"
                            >{{ $t("details.as") }}</span
                          >
                          <span
                            class="font-medium text-sm theme-text-secondary leading-tight line-clamp-2"
                            >{{ item.data.character || $t("details.unknownCharacter") }}</span
                          >
                          <CreditStatusBadge
                            class="mt-1 self-start"
                            :status="item.work.reviewed_status"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <ShowMoreButton :remaining-count="remainingGroupedWorks" @click="showMoreWorks" />
          </template>
        </section>
      </template>
    </PersonDetailsLayout>

    <div v-else class="text-center py-20 theme-text-muted min-h-screen">
      {{ $t("voiceActor.notFound") }}
    </div>

    <LazyReportModal
      v-if="hasOpenedReportModal"
      v-model:open="isReportModalOpen"
      :target-url="currentUrl"
    />
  </div>
</template>

<script setup lang="ts">
import { disablePublicPageCache, setPublicDetailData } from "../../utils/public-page-cache";
import PersonDetailsLayout from "../../components/layout/PersonDetailsLayout.vue";
import {
  useVoiceActorData,
  groupVoiceActorWorks,
  sliceVoiceActorWorkGroups,
  type VoiceActorWorkGroup,
  APP_LOCALES,
  PICTURE_LICENSES,
  isPictureLicense,
} from "@app/shared-logic";
import { fetchVoiceActorPageData } from "../../composables/useVoiceActorPageData";
import { useRefreshWhilePending } from "../../composables/useRefreshWhilePending";
import { useRouter, useRoute } from "vue-router";
import {
  Clapperboard as ClapperboardIcon,
  BadgeCheck as BadgeCheckIcon,
  Search as SearchIcon,
  Layers as LayersIcon,
  Film as FilmIcon,
  Tv as TvIcon,
  Gamepad2 as Gamepad2Icon,
  BookOpen as BookOpenIcon,
  Radio as RadioIcon,
  Megaphone as MegaphoneIcon,
  Smile as SmileIcon,
} from "lucide-vue-next";
import PortraitFrame from "../../components/PortraitFrame.vue";
import { useCharacterImages } from "../../composables/useCharacterImages";
import { useCharacterImageViewport } from "../../composables/useCharacterImageViewport";
import { computed, ref, watch } from "vue";
import { refDebounced } from "@vueuse/core";
import DetailsEditLink from "../../components/layout/details/DetailsEditLink.vue";
import DetailsReportButton from "../../components/layout/details/DetailsReportButton.vue";
import { useMediaImage } from "~/composables/useMediaImage";
import { useSupabasePreconnect } from "~/composables/useSupabasePreconnect";
import {
  absoluteUrl,
  breadcrumbList,
  isoDate,
  jsonLdLanguage,
  jsonLdScript,
  openGraphLocale,
  sameAsUrls,
  SCHEMA_CONTEXT,
  tmdbPersonUrl,
  truncateMetaText,
  validHttpUrl,
  wikidataUrl,
} from "../../utils/structured-data";
import type { ProfilePage, WithContext } from "schema-dts";
import { trackAnalytics } from "~/utils/analytics";

const mediaImage = useMediaImage();
useSupabasePreconnect();

const isReportModalOpen = ref(false);
const hasOpenedReportModal = ref(false);

function openReportModal(): void {
  hasOpenedReportModal.value = true;
  isReportModalOpen.value = true;
}

const supabase = useSupabaseClient();
const router = useRouter();

const route = useRoute();
const voiceActorId = Number(route.params.id);
const siteUrl = useSiteConfig().url;
const currentUrl = computed(() => new URL(route.fullPath, siteUrl).href);
const { locale, t, te } = useI18n();
const $t = t;
const $te = te;
const localePath = useLocalePath();

function normalizeContentType(contentType?: string | null): string {
  if (!contentType) return "movie";
  const c = contentType.toLowerCase().trim();
  if (
    c === "tv" ||
    c === "serie" ||
    c === "series" ||
    c === "show" ||
    c === "season" ||
    c === "episode"
  ) {
    return "tv";
  }
  if (c === "video_game" || c === "game") return "video_game";
  if (c === "audiobook" || c === "book") return "audiobook";
  if (c === "podcast") return "podcast";
  if (c === "advertisement" || c === "ad" || c === "commercial") {
    return "advertisement";
  }
  if (c === "toy") return "toy";
  if (c === "movie") return "movie";
  return c;
}

function getMediaLink(contentType?: string | null, mediaId?: number | string) {
  const c = normalizeContentType(contentType);
  if (c === "tv") return `/show/${mediaId}`;
  if (c === "video_game") return `/game/${mediaId}`;
  if (c === "audiobook") return `/audiobook/${mediaId}`;
  if (c === "podcast") return `/podcast/${mediaId}`;
  if (c === "advertisement") return `/advertisement/${mediaId}`;
  if (c === "toy") return `/toy/${mediaId}`;
  return `/movie/${mediaId}`;
}

function pageTmdbLanguage(): string {
  return APP_LOCALES.find((l) => l.code === locale.value)?.language || "en-US";
}

const voiceActorDataRequest = await useAsyncData(
  `voice-actor-${voiceActorId}-${locale.value}`,
  () => fetchVoiceActorPageData(voiceActorId, pageTmdbLanguage()),
  {
    getCachedData: (key, nuxtApp) => getHydrationCachedData(key, nuxtApp),
  },
);
const { data, pending, error } = voiceActorDataRequest;
if (import.meta.server && error.value) throw error.value;
// Titles and posters still loading on the server: this page is partial, so it must not fill the
// shared HTML cache. The browser asks again below and the next visit finds the data cached.
if (data.value?.pending) disablePublicPageCache();
setPublicDetailData({ voiceActor: data.value });
const mergedIntoId = data.value?.mergedIntoId;
if (mergedIntoId && mergedIntoId !== voiceActorId) {
  await navigateTo(localePath(`/voice-actor/${mergedIntoId}`), { redirectCode: 308 });
}

const voiceActorData = useVoiceActorData(data);
const claimed = computed(() => data.value?.claimed === true);
const { voiceActor, profilePicture, backdropPath, loading, searchQuery, filteredEnhancedWork } =
  voiceActorData;
onMounted(() => {
  if (data.value?.voiceActor && !error.value && !mergedIntoId) {
    trackAnalytics({ name: "voice_actor_viewed" });
  }
});

// The credit shown under the hero; only a complete credit (author and a known licence) is shown.
const pictureCredit = computed(() => {
  const credit = data.value?.pictureCredit;
  if (!credit || !profilePicture.value || !isPictureLicense(credit.license)) return null;
  const license = PICTURE_LICENSES[credit.license];
  return {
    author: credit.author,
    sourceUrl: credit.sourceUrl,
    licenseLabel: license.label,
    licenseUrl: license.url,
  };
});

const searchInput = ref("");
const debouncedSearch = refDebounced(searchInput, 150);
watch(debouncedSearch, (val) => {
  searchQuery.value = val;
});

const voiceActorDisplayName = computed(() =>
  [voiceActor.value?.firstname, voiceActor.value?.lastname].filter(Boolean).join(" "),
);

async function onHistoryReverted(): Promise<void> {
  await voiceActorDataRequest.refresh();
}

// A failed ask keeps what is already shown (the loader returns null on errors).
const worksLoading = useRefreshWhilePending(
  () => data.value?.pending === true,
  async () => {
    const next = await fetchVoiceActorPageData(voiceActorId, pageTmdbLanguage());
    if (next) data.value = next;
  },
);

const { user } = useClientUser();

const completenessScore = computed(() => {
  if (!voiceActor.value) return 0;
  let score = 0;
  if (voiceActor.value.firstname && voiceActor.value.lastname) score += 20;
  if (voiceActor.value.nationality) score += 20;
  if (voiceActor.value.date_of_birth) score += 20;
  if (voiceActor.value.bio) score += 20;
  if (profilePicture.value) score += 20;
  return score;
});

function syncVoiceActorData(newData: typeof data.value): void {
  if (!newData) return;

  voiceActorData.voiceActor.value = newData.voiceActor;
  if (newData.enhancedWorks) {
    voiceActorData.enhancedWorks.value = newData.enhancedWorks;
  }
  voiceActorData.medias.value = newData.medias;
  voiceActorData.profilePicture.value = newData.profilePicture;
  voiceActorData.backdropPath.value = newData.backdropPath;
  voiceActorData.potentialWikipediaUrl.value = newData.potentialWikipediaUrl;
  voiceActorData.loading.value = false;
}

watch(data, syncVoiceActorData, { immediate: true });
await voiceActorDataRequest;
syncVoiceActorData(data.value);

const actorName = computed(() => {
  if (!voiceActor.value) return "";
  return (
    voiceActor.value.voice_actor_name ||
    `${voiceActor.value.firstname} ${voiceActor.value.lastname}`
  );
});

const pageUrl = computed(() => new URL(localePath(`/voice-actor/${voiceActorId}`), siteUrl).href);

// The generated card when the server renders them, the shared square icon otherwise.
const ogImage = useOgImage(
  () => ({ type: "voice-actor", id: Number(voiceActorId) }),
  {
    url: () => new URL("/android-chrome-512x512.png", siteUrl).href,
    width: 512,
    height: 512,
    twitterCard: "summary",
  },
  () => actorName.value,
);
const voiceActorPageTitle = computed(() =>
  actorName.value
    ? t("seo.voiceActorTitle", { name: actorName.value })
    : t("seo.voiceActorTitleFallback"),
);
const actorDescription = computed(() => {
  if (!actorName.value) return t("seo.voiceActorDescriptionFallback");
  const workCount = data.value?.workCount ?? voiceActor.value?.work?.length ?? 0;
  const desc = t("seo.voiceActorDescription", {
    name: actorName.value,
    workCount,
  });
  return truncateMetaText(desc);
});

// Complete SEO metadata & JSON-LD Structured Data using unhead
useHead({
  title: voiceActorPageTitle,
  meta: [
    {
      name: "description",
      content: actorDescription,
    },
    {
      name: "keywords",
      content: computed(() => {
        const name = actorName.value || "";
        if (!name) return t("home.meta.keywords");
        return t("seo.voiceActorKeywords", { name });
      }),
    },
    { name: "robots", content: "index, follow" },
    // Open Graph
    {
      property: "og:title",
      content: voiceActorPageTitle,
    },
    { property: "og:description", content: actorDescription },
    { property: "og:type", content: "profile" },
    {
      property: "og:locale",
      content: computed(() => openGraphLocale(locale.value)),
    },
    { property: "og:logo", content: computed(() => new URL("/logo.png", siteUrl).href) },
    { property: "og:site_name", content: "DubbingBase" },
    // Twitter Card
    {
      name: "twitter:title",
      content: voiceActorPageTitle,
    },
    { name: "twitter:description", content: actorDescription },
  ],
  link: [
    { rel: "preconnect", href: "https://image.tmdb.org" },
    { rel: "dns-prefetch", href: "https://image.tmdb.org" },
  ],
  script: computed(() => {
    // Nothing while the voice actor is loading or failed to load.
    if (!voiceActor.value || !actorName.value) return [];
    return [
      jsonLdScript([
        {
          "@context": SCHEMA_CONTEXT,
          "@type": "ProfilePage",
          url: pageUrl.value,
          name: voiceActorPageTitle.value,
          inLanguage: jsonLdLanguage(locale.value),
          mainEntity: {
            "@type": "Person",
            name: actorName.value,
            jobTitle: t("seo.voiceActorTitleFallback"),
            image: validHttpUrl(
              mediaImage(profilePicture.value, { storageBucket: "voice_actor_profile_pictures" }) ||
                ogImage.value.url,
            ),
            url: pageUrl.value,
            description: voiceActor.value.bio ?? undefined,
            birthDate: isoDate(voiceActor.value.date_of_birth),
            nationality: voiceActor.value.nationality
              ? { "@type": "Country", name: voiceActor.value.nationality }
              : undefined,
            sameAs: sameAsUrls([
              ...Object.values(voiceActor.value.social_media_links ?? {}),
              wikidataUrl(voiceActor.value.wikidata_id),
              tmdbPersonUrl(voiceActor.value.tmdb_id),
            ]),
          },
        } satisfies WithContext<ProfilePage>,
        breadcrumbList([
          { name: t("nav.home"), url: absoluteUrl(siteUrl, localePath("/")) },
          { name: t("footer.voiceActors"), url: absoluteUrl(siteUrl, localePath("/voice-actors")) },
          { name: actorName.value, url: pageUrl.value },
        ]),
      ]),
    ];
  }),
});

const displayMode = ref<"grouped" | "list">("grouped");
const sortMode = ref<"popular" | "newest" | "oldest">("popular");
const activeTab = ref<string>("all");

const filteredWorks = computed(() => {
  const works = filteredEnhancedWork.value.filter((item) => {
    return (
      activeTab.value === "all" ||
      normalizeContentType(item.work.dubbing_projects?.content_type) === activeTab.value
    );
  });

  return [...works].sort((left, right) => {
    if (sortMode.value === "popular") {
      const voteOrder = (right.media.vote_count ?? 0) - (left.media.vote_count ?? 0);
      if (voteOrder !== 0) return voteOrder;
      return right.sortDate.localeCompare(left.sortDate);
    }
    const dateOrder = left.sortDate.localeCompare(right.sortDate);
    return sortMode.value === "oldest" ? dateOrder : -dateOrder;
  });
});
type VoiceActorWorkItem = (typeof filteredWorks.value)[number];

function getMediaTitle(media: VoiceActorWorkItem["media"]): string {
  if ("title" in media && media.title) return media.title;
  if ("name" in media && media.name) return media.name;
  return "";
}

function showPerformanceBadge(performance: string | null | undefined): boolean {
  const normalized = performance?.trim().toLowerCase();
  return Boolean(normalized && normalized !== "dialogues");
}

const VOICE_ACTOR_WORKS_BATCH_SIZE = 30;
const visibleWorksCount = ref(VOICE_ACTOR_WORKS_BATCH_SIZE);
const worksTotal = computed(() => filteredWorks.value.length);
const worksItems = computed(() =>
  displayMode.value === "list" ? filteredWorks.value.slice(0, visibleWorksCount.value) : [],
);
const allGroupedWorks = computed(() =>
  displayMode.value === "grouped" ? groupVoiceActorWorks(filteredWorks.value) : [],
);
const groupedWorks = computed(() =>
  sliceVoiceActorWorkGroups(allGroupedWorks.value, visibleWorksCount.value),
);
const visibleGroupedWorksCount = computed(() =>
  groupedWorks.value.reduce((sum, group) => sum + group.works.length, 0),
);
const remainingGroupedWorks = computed(() =>
  Math.max(0, worksTotal.value - visibleGroupedWorksCount.value),
);
// Only visible work cards are looked up, lazily after hydration.
function characterRequest(item: VoiceActorWorkItem) {
  const contentType = item.work.dubbing_projects?.content_type;
  const contentId = item.work.dubbing_projects?.content_id;
  return {
    mediaType: contentType === "tv" ? ("tv" as const) : ("movie" as const),
    mediaId: contentId ?? "",
    performer: { name: item.data.actor?.name },
    names:
      (contentType === "movie" || contentType === "tv") && contentId ? [item.data.character] : [],
  };
}
const characterImageRequests = computed(() =>
  [...worksItems.value, ...groupedWorks.value.flatMap((group) => group.works)].map(
    characterRequest,
  ),
);
const { activeRequests, observe: observeCharacterImages } =
  useCharacterImageViewport(characterImageRequests);
const { imageFor, reportImageError } = useCharacterImages(activeRequests, {
  batchProductions: true,
});

function showMoreWorks() {
  const currentlyVisible =
    displayMode.value === "grouped" ? visibleGroupedWorksCount.value : worksItems.value.length;
  visibleWorksCount.value =
    Math.max(visibleWorksCount.value, currentlyVisible) + VOICE_ACTOR_WORKS_BATCH_SIZE;
}

const CATEGORY_TABS_CONFIG = [
  { id: "all", labelKey: "search.all", icon: LayersIcon },
  {
    id: "movie",
    labelKey: "search.movie",
    icon: FilmIcon,
  },
  { id: "tv", labelKey: "search.tv", icon: TvIcon },
  {
    id: "video_game",
    labelKey: "search.videoGame",
    icon: Gamepad2Icon,
  },
  {
    id: "audiobook",
    labelKey: "search.audiobook",
    icon: BookOpenIcon,
  },
  {
    id: "podcast",
    labelKey: "search.podcast",
    icon: RadioIcon,
  },
  {
    id: "advertisement",
    labelKey: "search.advertisement",
    icon: MegaphoneIcon,
  },
  { id: "toy", labelKey: "search.toy", icon: SmileIcon },
] as const;

const categoryTabs = computed(() => {
  const allWorks = voiceActorData.enhancedWork.value || [];
  const searchFiltered = filteredEnhancedWork.value || [];

  const totalCounts: Record<string, number> = {
    all: allWorks.length,
    movie: 0,
    tv: 0,
    video_game: 0,
    audiobook: 0,
    podcast: 0,
    advertisement: 0,
    toy: 0,
  };

  for (const item of allWorks) {
    const cType = normalizeContentType(item.work.dubbing_projects?.content_type);
    totalCounts[cType] = (totalCounts[cType] || 0) + 1;
  }

  const filteredCounts: Record<string, number> = {
    all: searchFiltered.length,
    movie: 0,
    tv: 0,
    video_game: 0,
    audiobook: 0,
    podcast: 0,
    advertisement: 0,
    toy: 0,
  };

  for (const item of searchFiltered) {
    const cType = normalizeContentType(item.work.dubbing_projects?.content_type);
    filteredCounts[cType] = (filteredCounts[cType] || 0) + 1;
  }

  return CATEGORY_TABS_CONFIG.filter((cfg) => {
    if (cfg.id === "all") return true;
    return (totalCounts[cfg.id] || 0) > 0;
  }).map((cfg) => {
    return {
      id: cfg.id,
      label: $t(cfg.labelKey),
      icon: cfg.icon,
      count: filteredCounts[cfg.id] || 0,
      totalCount: totalCounts[cfg.id] || 0,
    };
  });
});

watch(categoryTabs, (tabs) => {
  if (activeTab.value !== "all" && !tabs.some((t) => t.id === activeTab.value)) {
    activeTab.value = "all";
  }
});

const workedStudios = computed(() => {
  const studiosMap = new Map<number, { id: number; name: string; logo_url: string | null }>();
  for (const item of filteredEnhancedWork.value) {
    const studio = item.work.dubbing_projects?.studios;
    if (studio && !studiosMap.has(studio.id)) {
      studiosMap.set(studio.id, studio);
    }
  }
  return Array.from(studiosMap.values()).sort((a, b) => a.name.localeCompare(b.name));
});

const resolveImageUrl = (path: string | undefined | null, mediaType?: string | null) =>
  mediaImage(
    path,
    normalizeContentType(mediaType) === "video_game"
      ? { igdbSize: "cover_big" }
      : { tmdbSize: "w185" },
  ) ?? "";

watch([searchQuery, activeTab, sortMode, displayMode], () => {
  visibleWorksCount.value = VOICE_ACTOR_WORKS_BATCH_SIZE;
});
</script>
