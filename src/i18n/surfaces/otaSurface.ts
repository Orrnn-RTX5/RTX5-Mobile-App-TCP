// =============================================================================
// FILE: src/i18n/surfaces/otaSurface.ts
//
// WHAT THIS FILE DOES (in simple words):
// Translation strings (across all 15 app languages) for the Over-the-Air (OTA)
// app update popup modal ("Update available", "Installing update", retry text).
// Merged into the main dictionary by `src/i18n/translations.ts`.
// =============================================================================

import type { LanguageCode } from '../../state/userPreferences';

export const otaSurface: Record<LanguageCode, Record<string, string>> = {
  "en": {
    "Update available": "Update available",
    "Update failed": "Update failed",
    "Retry install": "Retry install",
    "Install latest version": "Install latest version",
    "Install the latest version to get the newest app update.": "Install the latest version to get the newest app update.",
    "Please check your internet connection and try again.": "Please check your internet connection and try again.",
    "Finishing update": "Finishing update",
    "Installing update": "Installing update",
    "Installing...": "Installing...",
    "Later": "Later",
    "The update was not downloaded. Please try again.": "The update was not downloaded. Please try again."
  },
  "es": {
    "Update available": "Actualización disponible",
    "Update failed": "Falló la actualización",
    "Retry install": "Reintentar instalación",
    "Install latest version": "Instalar la última versión",
    "Install the latest version to get the newest app update.": "Instala la última versión para actualizar la aplicación.",
    "Please check your internet connection and try again.": "Comprueba tu conexión a internet e inténtalo de nuevo.",
    "Finishing update": "Finalizando actualización",
    "Installing update": "Instalando actualización",
    "Installing...": "Instalando...",
    "Later": "Más tarde",
    "The update was not downloaded. Please try again.": "No se descargó la actualización. Inténtalo de nuevo."
  },
  "pt": {
    "Update available": "Atualização disponível",
    "Update failed": "Falha na atualização",
    "Retry install": "Tentar instalar novamente",
    "Install latest version": "Instalar a versão mais recente",
    "Install the latest version to get the newest app update.": "Instale a versão mais recente para atualizar o aplicativo.",
    "Please check your internet connection and try again.": "Verifique sua conexão com a internet e tente novamente.",
    "Finishing update": "Finalizando atualização",
    "Installing update": "Instalando atualização",
    "Installing...": "Instalando...",
    "Later": "Mais tarde",
    "The update was not downloaded. Please try again.": "A atualização não foi baixada. Tente novamente."
  },
  "fr": {
    "Update available": "Mise à jour disponible",
    "Update failed": "Échec de la mise à jour",
    "Retry install": "Réessayer l’installation",
    "Install latest version": "Installer la dernière version",
    "Install the latest version to get the newest app update.": "Installez la dernière version pour mettre à jour l’application.",
    "Please check your internet connection and try again.": "Vérifiez votre connexion internet et réessayez.",
    "Finishing update": "Finalisation de la mise à jour",
    "Installing update": "Installation de la mise à jour",
    "Installing...": "Installation...",
    "Later": "Plus tard",
    "The update was not downloaded. Please try again.": "La mise à jour n’a pas été téléchargée. Réessayez."
  },
  "de": {
    "Update available": "Update verfügbar",
    "Update failed": "Update fehlgeschlagen",
    "Retry install": "Installation erneut versuchen",
    "Install latest version": "Neueste Version installieren",
    "Install the latest version to get the newest app update.": "Installieren Sie die neueste Version, um die App zu aktualisieren.",
    "Please check your internet connection and try again.": "Prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
    "Finishing update": "Update wird abgeschlossen",
    "Installing update": "Update wird installiert",
    "Installing...": "Installation läuft...",
    "Later": "Später",
    "The update was not downloaded. Please try again.": "Das Update wurde nicht heruntergeladen. Versuchen Sie es erneut."
  },
  "it": {
    "Update available": "Aggiornamento disponibile",
    "Update failed": "Aggiornamento non riuscito",
    "Retry install": "Riprova installazione",
    "Install latest version": "Installa l’ultima versione",
    "Install the latest version to get the newest app update.": "Installa l’ultima versione per aggiornare l’app.",
    "Please check your internet connection and try again.": "Controlla la connessione internet e riprova.",
    "Finishing update": "Completamento aggiornamento",
    "Installing update": "Installazione aggiornamento",
    "Installing...": "Installazione...",
    "Later": "Più tardi",
    "The update was not downloaded. Please try again.": "L’aggiornamento non è stato scaricato. Riprova."
  },
  "ru": {
    "Update available": "Доступно обновление",
    "Update failed": "Ошибка обновления",
    "Retry install": "Повторить установку",
    "Install latest version": "Установить последнюю версию",
    "Install the latest version to get the newest app update.": "Установите последнюю версию, чтобы обновить приложение.",
    "Please check your internet connection and try again.": "Проверьте подключение к интернету и повторите попытку.",
    "Finishing update": "Завершение обновления",
    "Installing update": "Установка обновления",
    "Installing...": "Установка...",
    "Later": "Позже",
    "The update was not downloaded. Please try again.": "Обновление не загружено. Повторите попытку."
  },
  "tr": {
    "Update available": "Güncelleme mevcut",
    "Update failed": "Güncelleme başarısız",
    "Retry install": "Kurulumu yeniden dene",
    "Install latest version": "Son sürümü yükle",
    "Install the latest version to get the newest app update.": "Uygulamayı güncellemek için son sürümü yükleyin.",
    "Please check your internet connection and try again.": "İnternet bağlantınızı kontrol edip yeniden deneyin.",
    "Finishing update": "Güncelleme tamamlanıyor",
    "Installing update": "Güncelleme yükleniyor",
    "Installing...": "Yükleniyor...",
    "Later": "Daha sonra",
    "The update was not downloaded. Please try again.": "Güncelleme indirilmedi. Yeniden deneyin."
  },
  "ar": {
    "Update available": "يتوفر تحديث",
    "Update failed": "فشل التحديث",
    "Retry install": "إعادة محاولة التثبيت",
    "Install latest version": "تثبيت أحدث إصدار",
    "Install the latest version to get the newest app update.": "ثبّت أحدث إصدار لتحديث التطبيق.",
    "Please check your internet connection and try again.": "تحقق من اتصالك بالإنترنت وحاول مرة أخرى.",
    "Finishing update": "جارٍ إكمال التحديث",
    "Installing update": "جارٍ تثبيت التحديث",
    "Installing...": "جارٍ التثبيت...",
    "Later": "لاحقًا",
    "The update was not downloaded. Please try again.": "لم يتم تنزيل التحديث. حاول مرة أخرى."
  },
  "hi": {
    "Update available": "अपडेट उपलब्ध है",
    "Update failed": "अपडेट विफल हुआ",
    "Retry install": "इंस्टॉल फिर से करें",
    "Install latest version": "नवीनतम संस्करण इंस्टॉल करें",
    "Install the latest version to get the newest app update.": "ऐप अपडेट करने के लिए नवीनतम संस्करण इंस्टॉल करें।",
    "Please check your internet connection and try again.": "अपना इंटरनेट कनेक्शन जाँचें और फिर से कोशिश करें।",
    "Finishing update": "अपडेट पूरा हो रहा है",
    "Installing update": "अपडेट इंस्टॉल हो रहा है",
    "Installing...": "इंस्टॉल हो रहा है...",
    "Later": "बाद में",
    "The update was not downloaded. Please try again.": "अपडेट डाउनलोड नहीं हुआ। फिर से कोशिश करें।"
  },
  "bn": {
    "Update available": "আপডেট উপলব্ধ",
    "Update failed": "আপডেট ব্যর্থ হয়েছে",
    "Retry install": "আবার ইনস্টল করুন",
    "Install latest version": "সর্বশেষ সংস্করণ ইনস্টল করুন",
    "Install the latest version to get the newest app update.": "অ্যাপ আপডেট করতে সর্বশেষ সংস্করণ ইনস্টল করুন।",
    "Please check your internet connection and try again.": "ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।",
    "Finishing update": "আপডেট সম্পূর্ণ হচ্ছে",
    "Installing update": "আপডেট ইনস্টল হচ্ছে",
    "Installing...": "ইনস্টল হচ্ছে...",
    "Later": "পরে",
    "The update was not downloaded. Please try again.": "আপডেট ডাউনলোড হয়নি। আবার চেষ্টা করুন।"
  },
  "zh": {
    "Update available": "有可用更新",
    "Update failed": "更新失败",
    "Retry install": "重试安装",
    "Install latest version": "安装最新版本",
    "Install the latest version to get the newest app update.": "安装最新版本以更新应用。",
    "Please check your internet connection and try again.": "请检查网络连接后重试。",
    "Finishing update": "正在完成更新",
    "Installing update": "正在安装更新",
    "Installing...": "正在安装...",
    "Later": "稍后",
    "The update was not downloaded. Please try again.": "更新未下载。请重试。"
  },
  "ja": {
    "Update available": "更新があります",
    "Update failed": "更新に失敗しました",
    "Retry install": "インストールを再試行",
    "Install latest version": "最新バージョンをインストール",
    "Install the latest version to get the newest app update.": "最新バージョンをインストールしてアプリを更新してください。",
    "Please check your internet connection and try again.": "インターネット接続を確認して再試行してください。",
    "Finishing update": "更新を完了しています",
    "Installing update": "更新をインストールしています",
    "Installing...": "インストール中...",
    "Later": "後で",
    "The update was not downloaded. Please try again.": "更新をダウンロードできませんでした。再試行してください。"
  },
  "ko": {
    "Update available": "업데이트 사용 가능",
    "Update failed": "업데이트 실패",
    "Retry install": "설치 다시 시도",
    "Install latest version": "최신 버전 설치",
    "Install the latest version to get the newest app update.": "최신 버전을 설치하여 앱을 업데이트하세요.",
    "Please check your internet connection and try again.": "인터넷 연결을 확인하고 다시 시도하세요.",
    "Finishing update": "업데이트 완료 중",
    "Installing update": "업데이트 설치 중",
    "Installing...": "설치 중...",
    "Later": "나중에",
    "The update was not downloaded. Please try again.": "업데이트가 다운로드되지 않았습니다. 다시 시도하세요."
  },
  "id": {
    "Update available": "Pembaruan tersedia",
    "Update failed": "Pembaruan gagal",
    "Retry install": "Coba instal lagi",
    "Install latest version": "Instal versi terbaru",
    "Install the latest version to get the newest app update.": "Instal versi terbaru untuk memperbarui aplikasi.",
    "Please check your internet connection and try again.": "Periksa koneksi internet dan coba lagi.",
    "Finishing update": "Menyelesaikan pembaruan",
    "Installing update": "Menginstal pembaruan",
    "Installing...": "Menginstal...",
    "Later": "Nanti",
    "The update was not downloaded. Please try again.": "Pembaruan tidak diunduh. Coba lagi."
  }
};
