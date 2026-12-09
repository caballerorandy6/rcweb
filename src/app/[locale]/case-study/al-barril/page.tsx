import type { Metadata } from "next";
import type { Locale } from "@/i18n/routing";
import CaseStudyPage, { caseStudyMetadata } from "@/components/sections/CaseStudyPage";

type Props = PageProps<"/[locale]/case-study/al-barril">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return caseStudyMetadata("alBarril", (await params).locale as Locale);
}

export default async function AlBarrilCaseStudyPage({ params }: Props) {
  return <CaseStudyPage caseKey="alBarril" locale={(await params).locale as Locale} />;
}
