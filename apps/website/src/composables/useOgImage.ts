import { computed, type ComputedRef } from "vue";
import {
  getOgImageMetadata,
  isOgImagesEnabled,
  type OgImageMetadata,
  type OgImageRef,
} from "#shared/og-image";

interface OgImageFallback {
  /** The page's own picture (poster, backdrop, portrait), used when no card is generated. */
  url: () => string;
  width?: number;
  height?: number;
  twitterCard?: OgImageMetadata["twitterCard"];
}

/**
 * Registers the Open Graph and Twitter image tags of a page: the generated preview card from
 * `/og/...` when the server can render it, the page's own picture otherwise. The page must not
 * set these tags itself, or the two registrations compete.
 */
export function useOgImage(
  ref: () => OgImageRef,
  fallback: OgImageFallback,
  alt?: () => string,
  /** Pages that share a route tree (a show page above its seasons) only own the tags while shown. */
  active: () => boolean = () => true,
): ComputedRef<OgImageMetadata> {
  const config = useRuntimeConfig();
  const siteUrl = useSiteConfig().url;
  const { locale } = useI18n();

  const metadata = computed(() =>
    getOgImageMetadata({
      enabled: isOgImagesEnabled(config.public.ogImagesEnabled),
      ref: ref(),
      locale: locale.value,
      siteUrl,
      fallback: {
        url: fallback.url(),
        width: fallback.width,
        height: fallback.height,
        twitterCard: fallback.twitterCard,
      },
    }),
  );

  useHead({
    meta: computed(() => {
      const og = metadata.value;
      if (!active() || !og.url) return [];
      const description = alt?.();
      return [
        { property: "og:image", content: og.url },
        ...(og.generated
          ? [
              { property: "og:image:type", content: "image/png" },
              { property: "og:image:width", content: String(og.width) },
              { property: "og:image:height", content: String(og.height) },
            ]
          : []),
        ...(description ? [{ property: "og:image:alt", content: description }] : []),
        { name: "twitter:card", content: og.twitterCard },
        { name: "twitter:image", content: og.url },
      ];
    }),
  });

  return metadata;
}
