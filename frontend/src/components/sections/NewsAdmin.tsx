"use client";

import { useState } from "react";
import ConfirmAction from "@/components/admin/catalog/ConfirmAction";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import NewsFormModal from "@/components/admin/news/NewsFormModal";
import NewsPreviewModal from "@/components/admin/news/NewsPreviewModal";
import { useAuth } from "@/components/auth/AuthProvider";
import { NEWS_CATEGORIES } from "@/components/landing/news-data";
import { AddIcon, EditIcon, TrashIcon, UnpublishIcon, UploadIcon } from "@/components/ui/PublicIcon";
import { ConfirmDialog } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useApiList } from "@/hooks/use-api";
import {
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
} from "@/lib/back-navigation";
import { formatVnDate, NEWS_CATEGORY_META } from "@/lib/news-store";
import type { NewsRecord } from "@/types/news";
import { isSafeMediaUrl } from "@/utils/url-safety";

export default function NewsAdmin() {
  const { can } = useAuth();
  const canCreateNews = can("news", "create");
  const canUpdateNews = can("news", "update");
  const canDeleteNews = can("news", "delete");
  const hasRowActions = canUpdateNews || canDeleteNews;
  const [search, setSearch] = useState("");
  const [selectedCat, setSelectedCat] = usePersistedState<string>("admin:news:cat", "");
  const [selectedStatus, setSelectedStatus] = usePersistedState<string>("admin:news:status", "");
  const debouncedSearch = useDebounced(search);

  const hasFilter = Boolean(debouncedSearch || selectedCat || selectedStatus);
  const allNews = useApiList<NewsRecord>("news", { pageSize: 200 });
  const filteredNews = useApiList<NewsRecord>(hasFilter ? "news" : null, {
    q: debouncedSearch,
    category: selectedCat,
    status: selectedStatus,
    pageSize: 200,
  });
  const newsList = hasFilter ? filteredNews : allNews;

  const [editingArticle, setEditingArticle] = usePersistedEditableSelection(
    "admin:news:edit",
    allNews.rows,
    (r) => r.id,
    allNews.loading,
  );
  const [previewArticle, setPreviewArticle] = usePersistedRecordSelection(
    "admin:news:preview",
    allNews.rows,
    (r) => r.id,
    allNews.loading,
  );
  const [confirmingToggleArticle, setConfirmingToggleArticle] = useState<NewsRecord | null>(null);
  const [confirmingEditArticle, setConfirmingEditArticle] = useState<NewsRecord | null>(null);
  const [deletingArticle, setDeletingArticle] = useState<NewsRecord | null>(null);

  const refreshAllNews = () => {
    void allNews.refresh();
    if (hasFilter) void filteredNews.refresh();
  };

  const createButton = canCreateNews ? (
    <button type="button" className="btn btn-primary" onClick={() => setEditingArticle("new")}>
      <AddIcon size={15} aria-hidden="true" />
      <span>Đăng tin mới</span>
    </button>
  ) : null;

  return (
    <>
      {canCreateNews && (
        <div className="page-header puc-sfb-desktop-header">
          <div className="header-actions">{createButton}</div>
        </div>
      )}

      {/* Bộ lọc & Danh sách bài viết */}
      <SearchFilterBar
        value={search}
        onChange={setSearch}
        mobileCreateAction={createButton}
        placeholder="Tìm tiêu đề, tác giả, tóm tắt…"
        filterModalTitle="Lọc bài viết"
        filters={[
          {
            id: "category",
            label: "Chuyên mục",
            value: selectedCat,
            options: NEWS_CATEGORIES.map((c) => ({
              value: c.id === "all" ? "" : c.id,
              label: c.label,
            })),
            onChange: setSelectedCat,
          },
          {
            id: "status",
            label: "Trạng thái",
            value: selectedStatus,
            allLabel: "Mọi trạng thái",
            options: [
              { value: "published", label: "Đã xuất bản" },
              { value: "draft", label: "Bản nháp" },
            ],
            onChange: setSelectedStatus,
          },
        ]}
      />

      <div className="table-wrap">
        <table className="news-admin-table">
          <thead>
            <tr>
              <th scope="col" style={{ width: 80 }}>Hình ảnh</th>
              <th scope="col">Bài viết</th>
              <th scope="col" style={{ width: 165 }}>Chuyên mục</th>
              <th scope="col" style={{ width: 120 }}>Ngày đăng</th>
              <th scope="col" style={{ width: 150 }}>Tác giả</th>
              <th scope="col" style={{ width: 120 }}>Trạng thái</th>
              {hasRowActions && (
                <th scope="col" style={{ width: 236, textAlign: "right" }}>Thao tác</th>
              )}
            </tr>
          </thead>
          <tbody>
            <ListStatusRow
              colSpan={hasRowActions ? 7 : 6}
              loading={newsList.loading}
              error={newsList.error}
              empty={newsList.rows.length === 0}
              emptyText="Không có bài viết"
              variant="newspaper"
              onRetry={newsList.refresh}
            />
            {newsList.rows.map((article) => {
              const catMeta = NEWS_CATEGORY_META[article.category] ?? NEWS_CATEGORY_META.visit;
              const imgSrc = isSafeMediaUrl(article.imageUrl) ? article.imageUrl : "/landing/news-field-visit.jpg";
              const isPublished = article.status === "published";
              const publishActionLabel = isPublished ? "Gỡ đăng" : "Xuất bản";

              return (
                <tr
                  key={article.id}
                  className="news-admin-row"
                  onClick={() => {
                    const selectedText =
                      typeof window !== "undefined" ? window.getSelection()?.toString().trim() : "";
                    if (selectedText) return;
                    setPreviewArticle(article);
                  }}
                >
                  <td className="news-admin-thumb-cell">
                    <div
                      style={{
                        width: 68,
                        height: 48,
                        borderRadius: 6,
                        overflow: "hidden",
                        background: "#ffffff",
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imgSrc}
                        alt=""
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                    </div>
                  </td>
                  <td className="news-admin-main-cell">
                    <div className="news-admin-main-wrap">
                      <div className="news-admin-mobile-thumb">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={imgSrc} alt="" />
                      </div>
                      <div className="news-admin-main-text">
                        <div className="news-admin-title-line">
                          {article.featured && (
                            <span className="badge badge-gold news-admin-featured-badge">
                              Tiêu điểm
                            </span>
                          )}
                          <button
                            type="button"
                            className="news-admin-title-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewArticle(article);
                            }}
                          >
                            {article.title}
                          </button>
                        </div>
                        <div className="news-admin-excerpt">{article.excerpt}</div>
                      </div>
                    </div>
                  </td>
                  <td data-label="Chuyên mục">
                    <span className={`badge ${catMeta.badge}`}>{catMeta.label}</span>
                  </td>
                  <td data-label="Ngày đăng" style={{ fontSize: 12.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                    {formatVnDate(article.publishedOn)}
                  </td>
                  <td data-label="Tác giả" style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{article.author}</td>
                  <td data-label="Trạng thái">
                    <span className={`badge ${isPublished ? "badge-green" : "badge-gold"}`}>
                      {isPublished ? "Đã xuất bản" : "Bản nháp"}
                    </span>
                  </td>
                  {hasRowActions && (
                    <td
                      className="news-admin-actions-cell"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="news-admin-circle-actions">
                        {canUpdateNews && (
                          <button
                            type="button"
                            className={`news-admin-circle-btn ${isPublished ? "" : "is-publish"}`.trim()}
                            aria-label={`${publishActionLabel}: ${article.title}`}
                            title={publishActionLabel}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmingToggleArticle(article);
                            }}
                          >
                            {isPublished ? (
                              <UnpublishIcon size={16} aria-hidden="true" />
                            ) : (
                              <UploadIcon size={16} aria-hidden="true" />
                            )}
                            <span className="row-action-label">{publishActionLabel}</span>
                          </button>
                        )}
                        {canUpdateNews && (
                          <button
                            type="button"
                            className="news-admin-circle-btn"
                            aria-label={`Sửa bài viết: ${article.title}`}
                            title="Sửa bài viết"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmingEditArticle(article);
                            }}
                          >
                            <EditIcon size={15} aria-hidden="true" />
                            <span className="row-action-label">Sửa</span>
                          </button>
                        )}
                        {canDeleteNews && (
                          <button
                            type="button"
                            className="news-admin-circle-btn is-danger"
                            aria-label={`Xóa bài viết: ${article.title}`}
                            title="Xóa bài viết"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeletingArticle(article);
                            }}
                          >
                            <TrashIcon size={15} aria-hidden="true" />
                            <span className="row-action-label">Xóa</span>
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editingArticle && (
        <NewsFormModal
          initial={editingArticle === "new" ? null : editingArticle}
          onClose={() => setEditingArticle(null)}
          onSaved={() => {
            setEditingArticle(null);
            refreshAllNews();
          }}
        />
      )}

      {previewArticle && (
        <NewsPreviewModal
          article={previewArticle}
          onClose={() => setPreviewArticle(null)}
          onEdit={canUpdateNews ? (art) => setEditingArticle(art) : undefined}
        />
      )}

      {confirmingToggleArticle && (
        <ConfirmAction
          title={confirmingToggleArticle.status === "published" ? "Gỡ đăng bài viết" : "Xuất bản bài viết"}
          message={
            confirmingToggleArticle.status === "published" ? (
              <>
                Gỡ bài viết <strong>{confirmingToggleArticle.title}</strong> khỏi trang chủ và chuyển về bản nháp?
              </>
            ) : (
              <>
                Xuất bản bài viết <strong>{confirmingToggleArticle.title}</strong> công khai lên trang chủ?
              </>
            )
          }
          method="post"
          path={`/news/${confirmingToggleArticle.id}/${confirmingToggleArticle.status === "published" ? "unpublish" : "publish"}`}
          confirmLabel={confirmingToggleArticle.status === "published" ? "Gỡ đăng" : "Xuất bản"}
          danger={confirmingToggleArticle.status === "published"}
          successMessage={
            confirmingToggleArticle.status === "published"
              ? "Đã gỡ bài viết về bản nháp."
              : "Đã xuất bản bài viết lên trang chủ."
          }
          onClose={() => setConfirmingToggleArticle(null)}
          onDone={() => {
            setConfirmingToggleArticle(null);
            refreshAllNews();
          }}
        />
      )}

      {confirmingEditArticle && (
        <ConfirmDialog
          title="Sửa bài viết"
          message={
            <>
              Mở biểu mẫu chỉnh sửa bài viết <strong>{confirmingEditArticle.title}</strong>?
            </>
          }
          confirmLabel="Chỉnh sửa"
          danger={false}
          onClose={() => setConfirmingEditArticle(null)}
          onConfirm={() => {
            const target = confirmingEditArticle;
            setConfirmingEditArticle(null);
            setEditingArticle(target);
          }}
        />
      )}

      {deletingArticle && (
        <ConfirmAction
          title="Xóa bài viết"
          message={
            <>
              Bạn có chắc chắn muốn xóa bài viết <strong>{deletingArticle.title}</strong>?
            </>
          }
          path={`/news/${deletingArticle.id}`}
          successMessage="Đã xóa bài viết."
          onClose={() => setDeletingArticle(null)}
          onDone={() => {
            setDeletingArticle(null);
            refreshAllNews();
          }}
        />
      )}
    </>
  );
}
