# تقرير ضمان الجودة — وِرد 1.5.0

هذا التقرير المختصر يطابق أدلة CI على نسخة التطبيق ذات الرأس `97dea17b921dcaac01168edc3070b782762d0c93` بتاريخ 6 ديسمبر 2026. التقرير التفصيلي في [source/QA-REPORT.md](../source/QA-REPORT.md).

| المسار | Workflow | النتيجة |
|---|---|---|
| PWA | [47684665042](https://github.com/abac332211-droid/WERD/actions/runs/47684665042) | نجاح |
| Android Debug | [47684665026](https://github.com/abac332211-droid/WERD/actions/runs/47684665026) | نجاح |
| اختبارات Node | التشغيلان أعلاه | 126/126، صفر إخفاق |
| بصمات المصدر | التشغيلان أعلاه | 41/41 SHA-256 |
| npm audit | التشغيلان أعلاه | 0 vulnerabilities عند audit-level=low |
| Gradle | Android run 47684665026 | BUILD SUCCESSFUL |

## الأصول

- PWA Artifact ID: `16001743199`، الحجم 390,252 بايت.
- SHA-256 لأرشيف PWA Artifact: `2dd8bd4a54ee9dc14cf0c9388788b5d65eb80e5f3fc13ab4a35cb29126b456e9`.
- Android Debug Artifact ID: `16002801077`، حجم Artifact ZIP: 4,154,319 بايت.
- SHA-256 لأرشيف Android Artifact: `858dceafaf0c7f484ac47694a3eb0d0f9f3aba9f8c1c2d0f70852a69f0e897a4`.

البصمات أعلاه تخص أرشيفات Artifact المرفوعة، وليست بصمة APK الخام. Android الناتج Debug وليس APK إنتاجيًا موقعًا.

## ملاحظات وحدود

- إصدارات Capacitor الأساسية وAndroid وCLI هي 7.6.11، وإضافة Local Notifications هي 7.0.7؛ التبعيات المقيدة موثقة في `source/QA-REPORT.md`.
- تدقيق npm يخص شجرة التبعيات فقط، ولا يساوي تدقيقًا أمنيًا شاملًا.
- التشفير لم يُنفذ بعد؛ بيانات المستخدم في localStorage والنسخ الاحتياطية JSON غير مشفرة. وثيقة [قرار التخزين الآمن](../source/SECURE-STORAGE-ADR.md) تصميم وليست تنفيذًا.
- لم يُختبر PWA على متصفح فعلي دون اتصال أو ترقية Cache، ولم تكتمل مراجعة الوصولية والمراجعة العلمية.
- اختبار الهاتف الفعلي مؤجل للمرحلة الميدانية الأخيرة، ولم يُنفذ بعد.
- PR #5 مفتوح ومسودة وغير مدمج، و`main` لم يتغير في هذه الدفعة.

نجاح CI لا يثبت التشفير أو اختبار الهاتف أو الاعتماد العلمي.
