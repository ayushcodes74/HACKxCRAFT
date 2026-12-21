export const items = [
  {
    "id": "rx-summary",
    "alt": "Prescription and Jan Aushadhi generic match sheet",
    "side": "left",
    "clean": "rotate(-3deg)",
    "width": 500,
    "height": 740,
    "component": "MedicalRxSheet",
    "messy": "translateX(1vw) translateY(-2vh) rotate(-6deg)",
    "pos": {
      "right": "12vw",
      "top": "46%",
      "bottom": "18%"
    }
  },
  {
    "id": "health-insurance-card",
    "alt": "Arogya Health Insurance Card with medical shield, policy number, member details, and coverage amount",
    "side": "left",
    "clean": "rotate(-3deg)",
    "width": 856,
    "height": 540,
    "component": "HealthInsuranceCard",
    "messy": "translateX(1vw) translateY(-2vh) rotate(-5deg)",
    "pos": {
      "right": "1vw",
      "top": "16%",
      "bottom": "56%"
    }
  },
  {
    "id": "blister-pack",
    "alt": "Prescription medicine blister pack",
    "side": "left",
    "clean": "rotate(-6deg)",
    "width": 332,
    "height": 588,
    "src": "/hero/blister-pack.png",
    "messy": "translateX(-1vw) translateY(-2vh) rotate(-12deg)",
    "pos": {
      "right": "7vw",
      "top": "52%",
      "bottom": "20%"
    }
  },
  {
    "id": "thermometer",
    "alt": "Digital clinical thermometer",
    "side": "left",
    "clean": "rotate(12deg)",
    "width": 215,
    "height": 801,
    "src": "/hero/thermometer.png",
    "messy": "translateX(1vw) translateY(-2vh) rotate(20deg)",
    "pos": {
      "right": "1vw",
      "top": "48%",
      "bottom": "20%"
    }
  },
  {
    "id": "stethoscope",
    "alt": "Clinical green and stainless steel stethoscope",
    "side": "right",
    "clean": "rotate(-6deg)",
    "width": 572,
    "height": 887,
    "src": "/hero/stethoscope.png",
    "messy": "translateX(1vw) translateY(-1vh) rotate(6deg)",
    "pos": {
      "left": "1vw",
      "top": "4%",
      "bottom": "64%"
    }
  },
  {
    "id": "doctor-consultation-photo",
    "alt": "Photograph of a doctor consulting warmly with a patient in a modern hospital",
    "side": "right",
    "clean": "rotate(-4deg)",
    "width": 800,
    "height": 1000,
    "component": "DoctorConsultationPhoto",
    "messy": "translateX(1vw) translateY(1vh) rotate(4deg)",
    "pos": {
      "left": "10vw",
      "top": "6%",
      "bottom": "56%"
    }
  },
  {
    "id": "medical-tablet",
    "alt": "Modern black-frame medical tablet displaying Arogya healthcare dashboard with Hospitals Nearby, Medicine Prices, Coverage Details, and Health Tips",
    "side": "right",
    "clean": "rotate(2deg)",
    "width": 780,
    "height": 1020,
    "component": "MedicalTablet",
    "messy": "translateX(-1vw) translateY(1vh) rotate(-2deg)",
    "pos": {
      "left": "4vw",
      "top": "36%",
      "bottom": "16%"
    }
  }
];
export const menus = {
  "products": [
    { "title": "Cost Estimator", "desc": "Rule/CSV benchmarks + ML itemized costs", "href": "#app/costs", "image": null, "icon": "ph-bank" },
    { "title": "Coverage Check", "desc": "PM-JAY, CGHS, BHEL & LIC rules", "href": "#app/costs", "image": null, "icon": "ph-cardholder" },
    { "title": "Labs & Imaging", "desc": "X-Ray, Ultrasound, MRI, CT & blood panels", "href": "#app/labs", "image": null, "icon": "ph-table" },
    { "title": "Jan Aushadhi", "desc": "Generic salt matching & Kendra finder", "href": "#app/ocr", "image": null, "icon": "ph-piggy-bank" },
    { "title": "ML Cost Model", "desc": "ExtraTreesRegressor (R² 0.9289, CV 0.9292)", "href": "#app/costs", "image": null, "icon": "ph-magic-wand" },
    { "title": "AI Health Chat", "desc": "EN/HI/Hinglish 5-step care journey", "href": "#app", "image": null, "icon": "ph-subtitles" },
    { "title": "OCR Analyzer", "desc": "Local RapidOCR for Rx, labs & bills", "href": "#app/ocr", "image": null, "icon": "ph-invoice" },
    { "title": "Emergency Directory", "desc": "108/112, ambulances & blood banks", "href": "#app/emergency", "image": null, "icon": "ph-lifebuoy" }
  ],
  "solutions": [
    { "title": "Patients & Families", "desc": "", "href": "#app/plans", "image": null, "icon": "ph-arrow-up-right" },
    { "title": "Compare Hospitals", "desc": "Govt, trust, private & corporate in Bhopal", "href": "#app/hospitals", "image": null, "icon": "ph-building-office" },
    { "title": "Verify Coverage", "desc": "Check cashless schemes & room caps", "href": "#app/costs", "image": null, "icon": "ph-cardholder" },
    { "title": "Save on Diagnostics", "desc": "Pathology & imaging center comparisons", "href": "#app/labs", "image": null, "icon": "ph-table" },
    { "title": "Find Generics", "desc": "Jan Aushadhi price & Kendra lookup", "href": "#app/ocr", "image": null, "icon": "ph-piggy-bank" },
    { "title": "Triage Symptoms", "desc": "EN/HI/Hinglish routing & red flags", "href": "#app", "image": null, "icon": "ph-question" },
    { "title": "Scan Prescriptions", "desc": "Local RapidOCR medicine extraction", "href": "#app/ocr", "image": null, "icon": "ph-invoice" },
    { "title": "Audit Bills", "desc": "Line-item checks & report summaries", "href": "#app/ocr", "image": null, "icon": "ph-subtitles" },
    { "title": "Emergency Care", "desc": "Ambulances & blood bank snapshots", "href": "#app/emergency", "image": null, "icon": "ph-lifebuoy" }
  ],
  "resources": []
};
