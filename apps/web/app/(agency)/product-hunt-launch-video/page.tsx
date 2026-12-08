import { ServicePage } from "@/components/agency/service-page";
import { serviceBySlug } from "@/lib/agency/services";
import { pageMetadata } from "@/lib/agency/seo";

const service = serviceBySlug("product-hunt-launch-video");

export const metadata = pageMetadata({
  title: service.metaTitle,
  description: service.metaDescription,
  path: "/product-hunt-launch-video",
});

export default function Page() {
  return <ServicePage service={service} />;
}
