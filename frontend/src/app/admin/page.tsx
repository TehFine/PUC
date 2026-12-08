import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import AdminApp from "@/components/admin/AdminApp";
import {
  hasPlausibleSessionCookies,
  resolveValidAdminRoute,
  type SectionId,
} from "@/lib/route-validation";

export type { SectionId };

export async function generateMetadata(): Promise<Metadata> {
  const cookieStore = await cookies();
  if (!hasPlausibleSessionCookies(cookieStore)) {
    return {
      title: "Không tìm thấy trang",
      robots: { index: false, follow: false },
    };
  }
  return {
    title: "Khu quản trị vùng trồng",
    robots: { index: false, follow: false },
  };
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const cookieStore = await cookies();
  if (!hasPlausibleSessionCookies(cookieStore)) {
    notFound();
  }
  const params = await searchParams;
  const resolved = resolveValidAdminRoute(params);
  if (!resolved) {
    notFound();
  }
  return <AdminApp initialSection={resolved.section} />;
}
