# تقرير ضمان الجودة — وِرد 1.5.0

هذا التقرير يلخص أدلة CI على الرأس `9060f0c82a4bd487fc60bfeaf3fec878ffea1a86` بتاريخ 7 ديسمبر 2026. التقرير التفصيلي في [source/QA-REPORT.md](../source/QA-REPORT.md).

| المسار | Workflow | النتيجة |
|---|---|---|
| PWA — PR | [47759627207](https://github.com/abac332211-droid/WERD/actions/runs/47759627207) | نجاح |
| PWA — push | [47759621350](https://github.com/abac332211-droid/WERD/actions/runs/47759621350) | نجاح |
| Android Debug — PR | [47759627151](https://github.com/abac332211-droid/WERD/actions/runs/47759627151) | نجاح |
| Android Debug — push | [47759621363](https://github.com/abac332211-droid/WERD/actions/runs/47759621363) | نجاح |
| اختبارات Node | التشغيلات الأربعة | 131/131، صفر إخفاق |
| بصمات المصدر | التشغيلات الأربعة | 45/45 SHA-256 |
| npm audit | التشغيلات الأربعة | 0 vulnerabilities عند audit-level=low |
| Gradle | Android run 47759621363 | BUILD SUCCESSFUL |

## الأصول

- PWA Artifact ID: `16034110078`، الحجم 390,349 بايت.
- SHA-256 لأرشيف PWA Artifact: `9b44890435a434d27fedad480248a9773a11eb75264e0c257c00ff87580bdb43`.
- Android Debug Artifact ID: `16032998997`، حجم Artifact ZIP: 4,155,206 بايت.
- SHA-256 لأرشيف Android Artifact: `ce052d9be53ba689277a86644ea79ba83a88f3ce7ac6705c7e1998a9da7cba6e`.

البصمات تخص أرشيفات Artifact المرفوعة وليست بصمة APK الخام. APK الحالي Debug وليس إنتاجيًا موقعًا.

## تغييرات الحماية الجديدة

- أضاف Android CI خطوة لتعديل Manifest المولّد وفرض `allowBackup=false` وربط قواعد استبعاد النسخ القديم وAndroid 12+ cloud/device transfer.
- أضيفت اختبارات للخصائص، وعدم التكرار، وفشل القالب غير المتوقع، وقواعد XML.
- هذه سياسة مؤقتة تعطل الاستعادة التلقائية للنظام؛ لم تُختبر استعادة فعلية على جهاز.
- بيانات المستخدم وملفات النسخ اليدوية ما زالت غير مشفرة. وثيقة [قرار التخزين الآمن](../source/SECURE-STORAGE-ADR.md) تصميم وليست تنفيذًا.

## الحدود

- لم يُختبر PWA على متصفح فعلي دون اتصال أو ترقية Cache.
- لم تكتمل مراجعة الوصولية والمراجعة العلمية المستقلة.
- اختبار الهاتف الفعلي مؤجل للمرحلة الميدانية الأخيرة، ولم يُنفذ بعد.
- PR #5 مفتوح ومسودة وغير مدمج، و`main` لم يتغير في هذه الدفعة.

نجاح CI لا يثبت التشفير أو اختبار الهاتف أو الاعتماد العلمي.
