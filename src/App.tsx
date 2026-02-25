import React, { useState, useRef } from "react";
import { GoogleGenAI } from "@google/genai";
import {
  Upload,
  FileText,
  AlertCircle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  FileSpreadsheet,
  File as FileIcon,
  Download,
} from "lucide-react";
import Markdown from "react-markdown";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import html2pdf from "html2pdf.js";

const SYSTEM_INSTRUCTION = `
Ты — эксперт по госзакупкам. Проанализируй этот документ (или набор документов).

Сначала напиши КРАТКОЕ РЕЗЮМЕ (1-2 абзаца):
- Суть закупки.
- Главные риски (если есть).
- Итоговый вердикт (участвовать или нет).

Затем напиши ПОДРОБНЫЙ ОТЧЕТ по структуре:
1. Что покупают (предмет).
2. Цена и сроки.
3. РИСКИ (штрафы, скрытые условия, проблемы).
4. ВЕРДИКТ: Стоит участвовать или нет (с подробным обоснованием).
`;

export default function App() {
  const [files, setFiles] = useState<File[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      addFiles(Array.from(e.target.files));
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      addFiles(Array.from(e.dataTransfer.files));
    }
  };

  const addFiles = (newFiles: File[]) => {
    setError(null);
    setFiles((prev) => [...prev, ...newFiles]);
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const analyzeTender = async () => {
    if (files.length === 0) return;
    setIsAnalyzing(true);
    setReport(null);
    setError(null);

    try {
      const parts: any[] = [];

      for (const file of files) {
        const extension = file.name.split(".").pop()?.toLowerCase();

        if (extension === "pdf") {
          const base64Data = await fileToBase64(file);
          parts.push({
            inlineData: {
              mimeType: "application/pdf",
              data: base64Data,
            },
          });
        } else if (["xlsx", "xls", "csv"].includes(extension || "")) {
          const arrayBuffer = await file.arrayBuffer();
          const workbook = XLSX.read(arrayBuffer);
          let text = `\n\n=== ДОКУМЕНТ: ${file.name} ===\n`;
          workbook.SheetNames.forEach((sheetName) => {
            const sheet = workbook.Sheets[sheetName];
            text += `\n--- Лист: ${sheetName} ---\n`;
            text += XLSX.utils.sheet_to_csv(sheet);
          });
          parts.push({ text });
        } else if (["docx"].includes(extension || "")) {
          const arrayBuffer = await file.arrayBuffer();
          const result = await mammoth.extractRawText({ arrayBuffer });
          parts.push({
            text: `\n\n=== ДОКУМЕНТ: ${file.name} ===\n${result.value}`,
          });
        } else if (["doc"].includes(extension || "")) {
          const formData = new FormData();
          formData.append("file", file);
          const res = await fetch("/api/extract-doc", {
            method: "POST",
            body: formData,
          });
          if (!res.ok) {
            throw new Error(`Не удалось обработать файл ${file.name}. Возможно, он поврежден.`);
          }
          const data = await res.json();
          parts.push({
            text: `\n\n=== ДОКУМЕНТ: ${file.name} ===\n${data.text}`,
          });
        } else if (["txt", "rtf"].includes(extension || "")) {
          const text = await file.text();
          parts.push({ text: `\n\n=== ДОКУМЕНТ: ${file.name} ===\n${text}` });
        } else {
          throw new Error(
            `Формат файла ${file.name} не поддерживается. Используйте PDF, DOCX, XLSX, XLS, CSV или TXT.`,
          );
        }
      }

      parts.push({
        text: "Проанализируй эти документы как единый тендер. Учитывай информацию из всех предоставленных файлов.",
      });

      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: { parts },
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
      });

      if (response.text) {
        setReport(response.text);
      } else {
        throw new Error("Не удалось получить ответ от нейросети.");
      }
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Произошла ошибка при анализе документов.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const downloadReport = () => {
    if (!report || !reportRef.current) return;
    
    const element = reportRef.current;
    const opt = {
      margin: 15,
      filename: `Тендерный_отчет_${new Date().toISOString().slice(0, 10)}.pdf`,
      image: { type: 'jpeg' as const, quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm' as const, format: 'a4', orientation: 'portrait' as const }
    };

    html2pdf().set(opt).from(element).save();
  };

  const reset = () => {
    setFiles([]);
    setReport(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const getFileIcon = (filename: string) => {
    const ext = filename.split(".").pop()?.toLowerCase();
    if (ext === "pdf")
      return <FileText className="w-6 h-6 text-red-500 shrink-0" />;
    if (["xls", "xlsx", "csv"].includes(ext || ""))
      return <FileSpreadsheet className="w-6 h-6 text-green-500 shrink-0" />;
    if (["doc", "docx"].includes(ext || ""))
      return <FileIcon className="w-6 h-6 text-blue-500 shrink-0" />;
    return <FileText className="w-6 h-6 text-neutral-500 shrink-0" />;
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 font-sans selection:bg-indigo-100 selection:text-indigo-900">
      <header className="bg-white border-b border-neutral-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2 text-indigo-600">
            <ShieldCheck className="w-6 h-6" />
            <h1 className="font-display font-semibold text-xl tracking-tight text-neutral-900">
              Анализатор Госзакупок
            </h1>
          </div>
          {report && (
            <button
              onClick={reset}
              className="flex items-center gap-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Новый анализ</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {!isAnalyzing && !report && (
          <div className="max-w-2xl mx-auto">
            <div className="text-center mb-8">
              <h2 className="font-display text-4xl font-semibold tracking-tight mb-4 text-neutral-900">
                Загрузите тендерную документацию
              </h2>
              <p className="text-neutral-500 text-lg max-w-xl mx-auto leading-relaxed">
                Искусственный интеллект проанализирует документы, выделит
                ключевые условия, найдет скрытые риски и вынесет вердикт об
                участии.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all duration-200 ${
                isDragging
                  ? "border-indigo-500 bg-indigo-50/50"
                  : "border-neutral-300 hover:border-neutral-400 hover:bg-neutral-50 bg-white"
              }`}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                multiple
                className="hidden"
              />
              <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-full flex items-center justify-center mx-auto mb-4">
                <Upload className="w-8 h-8" />
              </div>
              <h3 className="font-display text-xl font-medium mb-2">
                Нажмите или перетащите файлы
              </h3>
              <p className="text-sm text-neutral-500">
                Поддерживаются: PDF, DOCX, XLSX, XLS, CSV, TXT
              </p>
            </div>

            {error && (
              <div className="mt-6 p-4 bg-red-50 text-red-700 rounded-xl flex items-start gap-3">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <p className="text-sm">{error}</p>
              </div>
            )}

            {files.length > 0 && (
              <div className="mt-8">
                <h3 className="text-lg font-medium mb-4">
                  Выбранные файлы ({files.length}):
                </h3>
                <div className="space-y-3 mb-6">
                  {files.map((file, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between p-4 bg-white border border-neutral-200 rounded-xl shadow-sm"
                    >
                      <div className="flex items-center gap-3 overflow-hidden">
                        {getFileIcon(file.name)}
                        <div className="overflow-hidden">
                          <p
                            className="font-medium text-neutral-700 truncate"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <p className="text-xs text-neutral-400">
                            {(file.size / 1024 / 1024).toFixed(2)} МБ
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFile(index);
                        }}
                        className="p-2 text-neutral-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                        title="Удалить файл"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    analyzeTender();
                  }}
                  className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2 text-lg"
                >
                  <ShieldCheck className="w-6 h-6" />
                  Начать анализ тендера
                </button>
              </div>
            )}
          </div>
        )}

        {isAnalyzing && (
          <div className="max-w-2xl mx-auto text-center py-20">
            <div className="inline-flex items-center justify-center w-20 h-20 bg-indigo-50 text-indigo-600 rounded-full mb-6">
              <Loader2 className="w-10 h-10 animate-spin" />
            </div>
            <h2 className="font-display text-3xl font-semibold tracking-tight mb-3">
              Анализируем документы...
            </h2>
            <p className="text-neutral-500 flex items-center justify-center gap-2">
              <FileText className="w-4 h-4" />
              {files.length} файл(ов) в обработке
            </p>
            <div className="mt-8 max-w-sm mx-auto space-y-3 text-sm text-neutral-400">
              <div className="flex items-center gap-3">
                <div className="w-1.5 h-1.5 rounded-full bg-indigo-500"></div>
                <span>Извлекаем текст из файлов</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-1.5 h-1.5 rounded-full bg-indigo-500"></div>
                <span>Изучаем предмет закупки и сроки</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse"></div>
                <span className="text-neutral-600 font-medium">
                  Ищем подводные камни и риски...
                </span>
              </div>
            </div>
          </div>
        )}

        {report && !isAnalyzing && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-6">
              <div className="bg-white rounded-2xl p-6 shadow-sm border border-neutral-200">
                <h3 className="text-sm font-semibold text-neutral-500 uppercase tracking-wider mb-4">
                  Проанализировано
                </h3>
                <div className="space-y-4">
                  {files.map((f, i) => (
                    <div key={i} className="flex items-start gap-3">
                      {getFileIcon(f.name)}
                      <div className="overflow-hidden">
                        <p
                          className="font-medium text-sm text-neutral-900 truncate"
                          title={f.name}
                        >
                          {f.name}
                        </p>
                        <p className="text-xs text-neutral-500">
                          {(f.size / 1024 / 1024).toFixed(2)} МБ
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <button
                onClick={reset}
                className="w-full py-3 px-4 bg-white border border-neutral-200 hover:bg-neutral-50 text-neutral-700 font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                Загрузить новые документы
              </button>
            </div>

            <div className="lg:col-span-8">
              <div className="bg-white rounded-2xl shadow-sm border border-neutral-200 overflow-hidden">
                <div className="px-6 py-5 border-b border-neutral-200 bg-neutral-50/50 flex justify-between items-center">
                  <h2 className="font-display text-xl font-semibold text-neutral-900">
                    Отчет об анализе
                  </h2>
                  <button
                    onClick={downloadReport}
                    className="flex items-center gap-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 transition-colors bg-indigo-50 hover:bg-indigo-100 px-4 py-2 rounded-xl"
                  >
                    <Download className="w-4 h-4" />
                    Скачать PDF
                  </button>
                </div>
                <div className="p-6 sm:p-8 bg-white">
                  <div ref={reportRef} className="prose prose-neutral prose-indigo max-w-none prose-headings:font-display prose-h1:text-3xl prose-h2:text-2xl prose-h3:text-xl prose-a:text-indigo-600">
                    <Markdown>{report}</Markdown>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const base64 = reader.result.split(",")[1];
        resolve(base64);
      } else {
        reject(new Error("Failed to convert file to base64"));
      }
    };
    reader.onerror = (error) => reject(error);
  });
};
