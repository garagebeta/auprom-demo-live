#!/usr/bin/env python3
"""สไลด์นำเสนอระบบอู่พร้อม สำหรับผู้บริหาร"""

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdfcanvas

INK = "1C1914"
MUTED = "6E6A60"
PAPER = "F7F4EE"
CARD = "FAF9F5"
LINE = "D4CEC0"
NAVY = "243038"
TEAL = "2F4A56"
OK = "2C6A4C"
WARN = "8A5A22"

W, H = Inches(13.333), Inches(7.5)
FONT = "Tahoma"
FONT_PATH = "/usr/share/fonts/truetype/freefont/FreeSerif.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf"

SLIDES = [
    {
        "kind": "cover",
        "kicker": "สรุปเพื่อนำเสนอผู้บริหาร",
        "title": "อู่พร้อม",
        "subtitle": "ระบบบริหารอู่ซ่อมสีและตัวถัง\nตั้งแต่รับรถ จนถึงกำไร",
        "note": "กันยายน 2569",
    },
    {
        "kind": "summary",
        "kicker": "ข้อความสรุป",
        "title": "อ่านหน้านี้หน้าเดียว ก็เข้าใจทั้งระบบ",
        "points": [
            "อู่พร้อมคือสมุดงานของอู่ ทั้งใบงาน รูปรถ ช่าง QC และบัญชี อยู่ในที่เดียว",
            "แยกงานเงินสดกับงานประกันชัดเจน และแยกได้รายบริษัทประกัน",
            "กำไรคิดจากเงินที่ลูกค้าจ่ายจริง หรือยอดที่ประกันอนุมัติ ไม่ใช้ราคาที่เสนอ",
            "ค่าเพิ่มอย่างค่า EX แผลเก่า แล็คเกอร์ ขัดสี เคลือบแก้ว และพ่นสี นับเป็นกำไร ไม่นับเป็นต้นทุน",
            "เปิดได้ทั้งมือถือและคอมพิวเตอร์ ด้วยอีเมลอู่เดียวกัน ข้อมูลไม่ผูกกับเครื่อง",
        ],
    },
    {
        "kind": "cards",
        "kicker": "ปัญหาเดิม",
        "title": "ก่อนมีระบบ เจ้านายเห็นตัวเลขช้าและไม่ตรงกัน",
        "cards": [
            ("ชีตหลายไฟล์", "งาน รูป และบัญชีคนละที่ ต้องคีย์ซ้ำ แล้วยังไม่ตรงกัน"),
            ("เงินสดปนประกัน", "ไม่รู้ทันทีว่าใบไหนเป็นเงินสด ใบไหนของบริษัทใด"),
            ("ตามเงินประกันยาก", "ไม่เห็นว่าวางบิลแล้ว ตั้งเบิกแล้ว หรือยังไม่ได้รับเงิน"),
            ("กำไรไม่ใช่กำไรจริง", "มักใช้ราคาเสนอมาคิด ทั้งที่ลูกค้าหรือประกันจ่ายไม่เท่ากัน"),
        ],
    },
    {
        "kind": "menu",
        "kicker": "โครงสร้าง",
        "title": "แปดเมนู ครอบคลุมงานทั้งอู่",
        "items": [
            ("หน้าหลัก", "ภาพรวมงานวันนี้ และทางลัดที่ต้องทำต่อ"),
            ("งานซ่อม", "กระดานใบงาน ตั้งแต่รับรถจนส่งมอบ"),
            ("รับรถ", "เปิดใบงานใหม่ พร้อมความเสียหายและรูป"),
            ("นัดคิว", "นัดรถเข้า และนัดวันส่งเมื่อซ่อมเสร็จ"),
            ("อัลบั้ม", "รูปของแต่ละใบงาน ไม่ปนกัน"),
            ("ชีต", "ตารางงานทั้งอู่ ส่งออกไฟล์ได้"),
            ("รายงาน", "ยอดให้เจ้านายดูตามช่วงเวลา"),
            ("บัญชี", "รายรับ ต้นทุน กำไร ลูกหนี้ และสมุดรายวัน"),
        ],
    },
    {
        "kind": "flow",
        "kicker": "งานประจำวัน",
        "title": "ใบงานเดินเป็นขั้นตอนเดียวตลอดสาย",
        "steps": [
            ("1", "นัดคิว", "ลูกค้านัดรถเข้า"),
            ("2", "รับรถ", "เปิดใบงานและความเสียหาย"),
            ("3", "ซ่อม", "ช่างเคาะ โป๊ว สี ขัด"),
            ("4", "QC", "ตรวจก่อนส่ง"),
            ("5", "ส่งรถ", "นัดวันรับรถ"),
            ("6", "เก็บเงิน", "เงินสดหรือวางบิลประกัน"),
        ],
    },
    {
        "kind": "bullets",
        "kicker": "รับรถ",
        "title": "เปิดใบงานครั้งเดียว ได้ทั้งรถ แผล และรูป",
        "points": [
            "บันทึกทะเบียน รุ่น ลูกค้า และเลือกว่างานเงินสดหรืองานประกัน",
            "ความเสียหายเป็นตาราง เพิ่มและลบแถวได้ในใบงาน",
            "แต่ละแผลระบุระดับ A B C D และติ๊กได้ว่าประกันจัดหรืออู่จัด",
            "มีช่องหมายเหตุท้ายตารางความเสียหาย",
            "รูปถ่ายรวมเป็นอัลบั้มของใบงานนั้น สูงสุด 50 รูป",
            "ทะเบียนเดียวกันแต่คนละใบงาน รูปไม่ปนกัน",
        ],
    },
    {
        "kind": "cards",
        "kicker": "ช่างและต้นทุนค่าแรง",
        "title": "เห็นว่าใครทำแผนกไหน และค่าแรงรวมเท่าไร",
        "cards": [
            ("สี่แผนก", "ช่างเคาะ ช่างโป๊ว ช่างสี และช่างขัด"),
            ("หลายคนต่อแผนก", "เพิ่มหรือลบชื่อช่างได้ และพิมพ์ชื่อเองได้"),
            ("คิดเป็นวัน", "ใส่จำนวนวันได้ รวมครึ่งวัน เช่น 0.5"),
            ("ยอดรวมแก้ได้", "ระบบรวมทุกแผนกให้ หรือแก้ยอดต้นทุนค่าแรงเอง"),
        ],
    },
    {
        "kind": "bullets",
        "kicker": "ตรวจคุณภาพ",
        "title": "QC มีทั้งก่อนรับรถ และก่อนส่งรถ",
        "points": [
            "QC ก่อนรับรถ ตรวจสภาพรถ ของมีค่า และรอยเดิมที่ไม่รับซ่อม",
            "รายการ QC ก่อนรับรถ เพิ่มหรือลบได้ในการตั้งค่าอู่",
            "QC งานซ่อม ตรวจสี รอยต่อ ไฟ กระจก ความสะอาด และทดลองขับ",
            "เพิ่มหรือลบจุดตรวจได้ และช่องอื่น ๆ พิมพ์เองได้",
            "แต่ละชุดพับเปิดหรือปิดได้ เพื่อไม่กินพื้นที่หน้าจอ",
        ],
    },
    {
        "kind": "split",
        "kicker": "สองประเภทงาน",
        "title": "เงินสดกับประกัน ไม่ใช้สูตรกำไรเดียวกัน",
        "left_title": "งานเงินสด",
        "left": [
            "ใช้ยอดที่ลูกค้าจ่ายจริง",
            "รองรับการผ่อน ใส่และแก้วันที่ได้ทุกงวด",
            "เห็นยอดค้างของลูกค้าทันที",
        ],
        "right_title": "งานประกัน",
        "right": [
            "ใช้ยอดที่ประกันอนุมัติ ไม่ใช้ราคาที่อู่เสนอ",
            "แยกบริษัทประกันได้",
            "หนึ่งใบงานมีได้หลายใบเคลม",
        ],
    },
    {
        "kind": "bullets",
        "kicker": "งานประกัน",
        "title": "ตามบิลและตามเงินได้จากสถานะ",
        "points": [
            "สถานะวางบิล: ยังไม่วางบิล, วางบิลแล้ว, อนุมัติแล้ว, นัดรับเงิน, รับเงินแล้ว หรือประกันไม่จ่าย",
            "เห็นได้ว่าใบงานตั้งเบิกแล้วหรือยัง",
            "กรองดูเฉพาะบริษัทประกันแต่ละแห่ง",
            "ในใบเคลมระบุความเสียหาย อะไหล่แต่ละส่วน และระดับความเสียหายได้",
            "ใส่วันที่ลูกค้าจ่ายจริง วันที่ประกันอนุมัติ และวันผ่อน แล้วแก้ภายหลังได้",
        ],
    },
    {
        "kind": "cards",
        "kicker": "รายได้ที่นับเป็นกำไร",
        "title": "ค่าเพิ่มไม่ถูกเอาไปรวมกับต้นทุน",
        "cards": [
            ("ค่า EX", "ระบุเป็นจำนวนเงิน แยกได้แต่ละใบเคลม เพิ่ม ลบ และแก้ได้"),
            ("แผลเก่า", "มีรายการย่อย มียอดเงินแต่ละรายการ และยอดสรุป"),
            ("งานเสริมสี", "ค่าแล็คเกอร์ ค่าขัดสี ค่าเคลือบแก้ว และค่าพ่นสี"),
            ("วันที่เก็บเงิน", "ใส่และแก้วันที่เก็บค่าเหล่านี้ได้"),
        ],
    },
    {
        "kind": "bullets",
        "kicker": "ต้นทุน",
        "title": "ต้นทุนมาจากของที่ใช้จริง แต่ยังแก้ยอดรวมได้",
        "points": [
            "ต้นทุนค่าแรง รวมจากช่างทุกแผนก หรือพิมพ์ยอดรวมเอง",
            "ต้นทุนอะไหล่ รวมจากรายการอะไหล่ หรือพิมพ์ยอดรวมเอง",
            "ราคาที่เสนอลูกค้า และราคาที่เสนอประกัน ไม่ถูกนำไปคิดกำไร",
            "กำไร = เงินที่รับจริงหรือยอดอนุมัติ + ค่าเพิ่ม − ต้นทุนค่าแรง − ต้นทุนอะไหล่",
        ],
    },
    {
        "kind": "bullets",
        "kicker": "บัญชี",
        "title": "หน้าบัญชีจัดแบบชีต เพื่อให้เจ้านายอ่านยอดได้เร็ว",
        "points": [
            "สามหมวด: รายงาน, ลูกหนี้ และสมุดรายวัน",
            "เลือกช่วงได้ทั้งสัปดาห์ เดือน ไตรมาส ปี หรือดูทั้งหมด",
            "กรองเฉพาะเงินสด เฉพาะประกัน หรือเจาะรายบริษัท",
            "กรองสถานะวางบิล และว่าตั้งเบิกแล้วหรือยัง",
            "ตารางแยกเล่มเงินสดกับเล่มประกัน",
            "ที่ทะเบียนมีแถบสีบอกประเภทงาน และสถานะวางบิล",
            "กดหัวตารางเพื่อเรียง เช่น วันที่ ชื่อ ราคา และเลือกดูทีละ 50, 100 หรือ 200 รายการ",
        ],
    },
    {
        "kind": "cards",
        "kicker": "สิ่งที่เจ้านายเปิดดู",
        "title": "ไม่ต้องไล่ทุกใบงาน ก็เห็นสุขภาพอู่",
        "cards": [
            ("รายงาน", "รายรับ ต้นทุน และกำไรหรือขาดทุนของช่วงที่เลือก"),
            ("ลูกหนี้", "กดยอดลูกหนี้แล้วเห็นว่างานไหนยังค้าง"),
            ("ชีต", "ตารางทั้งอู่ ส่งออกไฟล์ไปเปิดต่อได้"),
            ("บริษัทประกัน", "เลือกบริษัท แล้วดูว่าใบไหนยังไม่วางบิลหรือยังไม่ได้รับเงิน"),
        ],
    },
    {
        "kind": "bullets",
        "kicker": "ข้อมูลและความต่อเนื่อง",
        "title": "เปลี่ยนเครื่องแล้วงานไม่หาย",
        "points": [
            "ข้อมูลอู่ผูกกับอีเมลที่ใช้เข้าสู่ระบบ ไม่ผูกกับมือถือหรือคอมพิวเตอร์เครื่องใดเครื่องหนึ่ง",
            "ทุกเครื่องที่เข้าอีเมลเดียวกันเห็นงานชุดเดียวกัน",
            "รูปถูกเก็บแยกจากตัวเลข เพื่อให้เปิดใบงานได้เร็วและไฟล์ไม่บวม",
            "สมาชิกใหม่สมัครใช้เองไม่ได้ ต้องได้รับอนุญาตจากผู้ดูแลก่อน",
            "มีชุดข้อมูลตัวอย่างแยกต่างหาก ปิดแล้วหาย ไม่ทับข้อมูลร้านจริง",
        ],
    },
    {
        "kind": "cards",
        "kicker": "ผลที่ได้",
        "title": "อู่ทำงานจากใบงานจริง ไม่ได้คีย์ซ้ำในสมุดอีกเล่ม",
        "cards": [
            ("งานไม่หลุด", "นัด รับรถ ซ่อม QC และนัดส่ง อยู่ในใบงานเดียวกัน"),
            ("เงินไม่มั่ว", "เงินสดกับประกันคนละเล่ม กำไรใช้ยอดที่เกิดจริง"),
            ("ตามเคลมได้", "รู้ว่าบริษัทไหน วางบิลถึงไหน และตั้งเบิกหรือยัง"),
            ("เจ้านายดูเองได้", "เปิดหน้าบัญชีหรือรายงาน ก็เห็นยอดโดยไม่ต้องรอให้ลูกน้องสรุป"),
        ],
    },
    {
        "kind": "close",
        "kicker": "อู่พร้อม",
        "title": "ระบบเดียว\nตั้งแต่รับรถจนถึงกำไร",
        "subtitle": "พร้อมให้ผู้บริหารเปิดดูยอดได้เองทุกช่วงเวลา",
    },
]


def rgb(hex_color: str) -> RGBColor:
    return RGBColor.from_string(hex_color)


def style_run(run, size, bold, color):
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = rgb(color)
    run.font.name = FONT
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:latin", "a:ea", "a:cs"):
        node = rpr.find(qn(tag))
        if node is None:
            node = rpr.makeelement(qn(tag), {})
            rpr.append(node)
        node.set("typeface", FONT)


def add_text(slide, text, x, y, w, h, size, bold, color, align=PP_ALIGN.LEFT):
    box = slide.shapes.add_textbox(x, y, w, h)
    frame = box.text_frame
    frame.word_wrap = True
    frame.auto_size = None
    frame.margin_left = Emu(0)
    frame.margin_right = Emu(0)
    frame.margin_top = Emu(0)
    frame.margin_bottom = Emu(0)
    p = frame.paragraphs[0]
    p.alignment = align
    run = p.add_run()
    run.text = text
    style_run(run, size, bold, color)
    return box


def add_lines(slide, lines, x, y, w, h, size=18, color=INK, gap=8):
    box = slide.shapes.add_textbox(x, y, w, h)
    frame = box.text_frame
    frame.word_wrap = True
    for index, line in enumerate(lines):
        p = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        p.alignment = PP_ALIGN.LEFT
        p.space_after = Pt(gap)
        run = p.add_run()
        run.text = line
        style_run(run, size, False, color)
    return box


def rect(slide, x, y, w, h, fill):
    shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
    shape.adjustments[0] = 0.08
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(fill)
    shape.line.fill.background()
    return shape


def bar(slide, x, y, w, h, fill):
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(fill)
    shape.line.fill.background()
    return shape


def chrome(slide, page, total, kicker):
    bar(slide, 0, 0, Inches(0.12), H, NAVY)
    add_text(slide, "อู่พร้อม", Inches(0.48), Inches(0.28), Inches(3), Inches(0.32), 12, True, TEAL)
    add_text(slide, kicker, Inches(0.48), Inches(0.52), Inches(8), Inches(0.28), 13, False, MUTED)
    add_text(slide, f"{page} / {total}", Inches(11.4), Inches(7.05), Inches(1.5), Inches(0.28), 11, False, MUTED, PP_ALIGN.RIGHT)


def build_pptx(path: str):
    prs = Presentation()
    prs.slide_width = W
    prs.slide_height = H
    blank = prs.slide_layouts[6]
    total = len(SLIDES)
    for index, spec in enumerate(SLIDES, start=1):
        slide = prs.slides.add_slide(blank)
        bg = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, W, H)
        bg.fill.solid()
        bg.fill.fore_color.rgb = rgb(PAPER)
        bg.line.fill.background()
        kind = spec["kind"]
        if kind == "cover":
            bar(slide, 0, 0, Inches(0.28), H, NAVY)
            add_text(slide, spec["kicker"], Inches(0.8), Inches(1.7), Inches(10), Inches(0.4), 16, False, TEAL)
            add_text(slide, spec["title"], Inches(0.75), Inches(2.15), Inches(11), Inches(1.3), 60, True, NAVY)
            add_text(slide, spec["subtitle"], Inches(0.8), Inches(3.7), Inches(9), Inches(1.3), 24, False, INK)
            add_text(slide, spec["note"], Inches(0.8), Inches(6.4), Inches(6), Inches(0.4), 14, False, MUTED)
            continue
        if kind == "close":
            bar(slide, 0, 0, W, H, NAVY)
            add_text(slide, spec["kicker"], Inches(0.8), Inches(1.8), Inches(10), Inches(0.4), 16, False, "D4CEC0")
            add_text(slide, spec["title"], Inches(0.75), Inches(2.3), Inches(11), Inches(2.2), 44, True, "F7F4EE")
            add_text(slide, spec["subtitle"], Inches(0.8), Inches(5.1), Inches(10), Inches(0.6), 20, False, "E7E2D6")
            continue
        chrome(slide, index, total, spec["kicker"])
        add_text(slide, spec["title"], Inches(0.48), Inches(0.88), Inches(12.2), Inches(0.9), 30, True, NAVY)
        if kind in ("summary", "bullets"):
            add_lines(slide, [f"•  {line}" for line in spec["points"]], Inches(0.55), Inches(2.0), Inches(12.1), Inches(4.8), 20, INK, 10)
        elif kind == "cards":
            cards = spec["cards"]
            for i, (title, body) in enumerate(cards):
                col = i % 2
                row = i // 2
                x = Inches(0.48 + col * 6.35)
                y = Inches(2.05 + row * 2.25)
                rect(slide, x, y, Inches(6.05), Inches(2.05), CARD)
                bar(slide, x, y, Inches(0.1), Inches(2.05), OK if i % 2 == 0 else TEAL)
                add_text(slide, title, x + Inches(0.35), y + Inches(0.28), Inches(5.4), Inches(0.45), 20, True, NAVY)
                add_text(slide, body, x + Inches(0.35), y + Inches(0.85), Inches(5.4), Inches(0.95), 16, False, INK)
        elif kind == "menu":
            items = spec["items"]
            for i, (title, body) in enumerate(items):
                col = i % 4
                row = i // 4
                x = Inches(0.42 + col * 3.2)
                y = Inches(2.1 + row * 2.35)
                rect(slide, x, y, Inches(3.02), Inches(2.15), CARD)
                add_text(slide, f"{i + 1:02d}", x + Inches(0.2), y + Inches(0.18), Inches(2.5), Inches(0.35), 12, True, TEAL)
                add_text(slide, title, x + Inches(0.2), y + Inches(0.55), Inches(2.6), Inches(0.45), 18, True, NAVY)
                add_text(slide, body, x + Inches(0.2), y + Inches(1.1), Inches(2.6), Inches(0.85), 13, False, INK)
        elif kind == "flow":
            steps = spec["steps"]
            for i, (num, title, body) in enumerate(steps):
                x = Inches(0.4 + i * 2.14)
                rect(slide, x, Inches(2.5), Inches(1.98), Inches(2.7), CARD)
                add_text(slide, num, x + Inches(0.16), Inches(2.68), Inches(1.6), Inches(0.45), 20, True, TEAL)
                add_text(slide, title, x + Inches(0.16), Inches(3.2), Inches(1.66), Inches(0.7), 18, True, NAVY)
                add_text(slide, body, x + Inches(0.16), Inches(4.0), Inches(1.66), Inches(0.9), 13, False, INK)
        elif kind == "split":
            rect(slide, Inches(0.48), Inches(2.15), Inches(6.0), Inches(4.4), CARD)
            rect(slide, Inches(6.85), Inches(2.15), Inches(6.0), Inches(4.4), CARD)
            bar(slide, Inches(0.48), Inches(2.15), Inches(6.0), Inches(0.12), OK)
            bar(slide, Inches(6.85), Inches(2.15), Inches(6.0), Inches(0.12), TEAL)
            add_text(slide, spec["left_title"], Inches(0.75), Inches(2.45), Inches(5.4), Inches(0.5), 22, True, OK)
            add_text(slide, spec["right_title"], Inches(7.12), Inches(2.45), Inches(5.4), Inches(0.5), 22, True, TEAL)
            add_lines(slide, [f"•  {line}" for line in spec["left"]], Inches(0.75), Inches(3.2), Inches(5.4), Inches(3), 18, INK, 12)
            add_lines(slide, [f"•  {line}" for line in spec["right"]], Inches(7.12), Inches(3.2), Inches(5.4), Inches(3), 18, INK, 12)
    prs.save(path)


def draw_pdf_page(c, spec, page, total):
    width, height = 960, 540
    c.setFillColor(f"#{PAPER}")
    c.rect(0, 0, width, height, fill=1, stroke=0)
    kind = spec["kind"]
    if kind == "cover":
        c.setFillColor(f"#{NAVY}")
        c.rect(0, 0, 18, height, fill=1, stroke=0)
        c.setFillColor(f"#{TEAL}")
        c.setFont("Body", 14)
        c.drawString(52, 400, spec["kicker"])
        c.setFillColor(f"#{NAVY}")
        c.setFont("Body-Bold", 42)
        c.drawString(50, 340, spec["title"])
        c.setFillColor(f"#{INK}")
        c.setFont("Body", 18)
        y = 280
        for line in spec["subtitle"].split("\n"):
            c.drawString(52, y, line)
            y -= 28
        c.setFillColor(f"#{MUTED}")
        c.setFont("Body", 12)
        c.drawString(52, 48, spec["note"])
        return
    if kind == "close":
        c.setFillColor(f"#{NAVY}")
        c.rect(0, 0, width, height, fill=1, stroke=0)
        c.setFillColor(HexColor("#D4CEC0"))
        c.setFont("Body", 14)
        c.drawString(52, 390, spec["kicker"])
        c.setFillColor(HexColor("#F7F4EE"))
        c.setFont("Body-Bold", 34)
        y = 330
        for line in spec["title"].split("\n"):
            c.drawString(50, y, line)
            y -= 46
        c.setFillColor(HexColor("#E7E2D6"))
        c.setFont("Body", 16)
        c.drawString(52, 120, spec["subtitle"])
        return
    c.setFillColor(f"#{NAVY}")
    c.rect(0, 0, 8, height, fill=1, stroke=0)
    c.setFillColor(f"#{TEAL}")
    c.setFont("Body-Bold", 11)
    c.drawString(36, 508, "อู่พร้อม")
    c.setFillColor(f"#{MUTED}")
    c.setFont("Body", 11)
    c.drawString(110, 508, spec["kicker"])
    c.drawRightString(930, 22, f"{page} / {total}")
    c.setFillColor(f"#{NAVY}")
    c.setFont("Body-Bold", 22)
    c.drawString(36, 468, spec["title"])
    if kind in ("summary", "bullets"):
        c.setFont("Body", 14)
        c.setFillColor(f"#{INK}")
        y = 420
        for line in spec["points"]:
            c.setFont("Body", 12)
            c.drawString(42, y, "•")
            text_object = c.beginText(62, y)
            text_object.setFont("Body", 12)
            text_object.setFillColor(f"#{INK}")
            wrap(text_object, line, 840, 12, 22, 2)
            c.drawText(text_object)
            y -= 50
    elif kind == "cards":
        for i, (title, body) in enumerate(spec["cards"]):
            col, row = i % 2, i // 2
            x, y = 36 + col * 460, 250 - row * 160
            c.setFillColor(f"#{CARD}")
            c.roundRect(x, y, 440, 145, 8, fill=1, stroke=0)
            c.setFillColor(f"#{OK if i % 2 == 0 else TEAL}")
            c.rect(x, y, 6, 145, fill=1, stroke=0)
            c.setFillColor(f"#{NAVY}")
            c.setFont("Body-Bold", 15)
            c.drawString(x + 22, y + 108, title)
            c.setFillColor(f"#{INK}")
            text_object = c.beginText(x + 22, y + 78)
            text_object.setFont("Body", 12)
            wrap(text_object, body, 390, 12, 18)
            c.drawText(text_object)
    elif kind == "menu":
        for i, (title, body) in enumerate(spec["items"]):
            col, row = i % 4, i // 4
            x, y = 28 + col * 234, 262 - row * 190
            c.setFillColor(f"#{CARD}")
            c.roundRect(x, y, 222, 176, 8, fill=1, stroke=0)
            c.setFillColor(f"#{TEAL}")
            c.setFont("Body-Bold", 10)
            c.drawString(x + 14, y + 146, f"{i + 1:02d}")
            c.setFillColor(f"#{NAVY}")
            c.setFont("Body-Bold", 14)
            c.drawString(x + 14, y + 122, title)
            c.setFillColor(f"#{INK}")
            text_object = c.beginText(x + 14, y + 96)
            text_object.setFont("Body", 11)
            text_object.setFillColor(f"#{INK}")
            wrap(text_object, body, 192, 11, 16, 4)
            c.drawText(text_object)
    elif kind == "flow":
        for i, (num, title, body) in enumerate(spec["steps"]):
            x = 28 + i * 156
            c.setFillColor(f"#{CARD}")
            c.roundRect(x, 180, 146, 200, 8, fill=1, stroke=0)
            c.setFillColor(f"#{TEAL}")
            c.setFont("Body-Bold", 16)
            c.drawString(x + 14, 330, num)
            c.setFillColor(f"#{NAVY}")
            c.setFont("Body-Bold", 14)
            c.drawString(x + 14, 300, title)
            c.setFillColor(f"#{INK}")
            text_object = c.beginText(x + 14, 270)
            text_object.setFont("Body", 11)
            wrap(text_object, body, 118, 11, 16)
            c.drawText(text_object)
    elif kind == "split":
        c.setFillColor(f"#{CARD}")
        c.roundRect(36, 70, 430, 360, 8, fill=1, stroke=0)
        c.roundRect(490, 70, 430, 360, 8, fill=1, stroke=0)
        c.setFillColor(f"#{OK}")
        c.rect(36, 418, 430, 8, fill=1, stroke=0)
        c.setFillColor(f"#{TEAL}")
        c.rect(490, 418, 430, 8, fill=1, stroke=0)
        c.setFont("Body-Bold", 16)
        c.setFillColor(f"#{OK}")
        c.drawString(56, 385, spec["left_title"])
        c.setFillColor(f"#{TEAL}")
        c.drawString(510, 385, spec["right_title"])
        y = 340
        c.setFillColor(f"#{INK}")
        c.setFont("Body", 13)
        for line in spec["left"]:
            c.drawString(56, y, f"•  {line}")
            y -= 36
        y = 340
        for line in spec["right"]:
            c.drawString(510, y, f"•  {line}")
            y -= 36


def wrap(text_object, text, max_width, size, leading, max_lines=6):
    text_object.setLeading(leading)
    chunks = []
    for word in text.split(" "):
        if pdfmetrics.stringWidth(word, "Body", size) <= max_width:
            chunks.append(word)
            continue
        buf = ""
        for ch in word:
            trial = buf + ch
            if pdfmetrics.stringWidth(trial, "Body", size) > max_width and buf:
                chunks.append(buf)
                buf = ch
            else:
                buf = trial
        if buf:
            chunks.append(buf)
    lines = []
    line = ""
    for chunk in chunks:
        trial = chunk if not line else line + " " + chunk
        if pdfmetrics.stringWidth(trial, "Body", size) <= max_width:
            line = trial
        else:
            if line:
                lines.append(line)
            line = chunk
    if line:
        lines.append(line)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        if not lines[-1].endswith("…"):
            lines[-1] = lines[-1][:-1] + "…"
    for item in lines:
        text_object.textLine(item)
    return max(leading, len(lines) * leading) + 8


def build_pdf(path: str):
    pdfmetrics.registerFont(TTFont("Body", FONT_PATH))
    pdfmetrics.registerFont(TTFont("Body-Bold", FONT_BOLD))
    c = pdfcanvas.Canvas(path, pagesize=(960, 540))
    total = len(SLIDES)
    for index, spec in enumerate(SLIDES, start=1):
        draw_pdf_page(c, spec, index, total)
        c.showPage()
    c.save()


if __name__ == "__main__":
    build_pptx("/workspace/artifacts/ouprom-briefing.pptx")
    build_pdf("/workspace/artifacts/ouprom-briefing.pdf")
    print("ok", len(SLIDES))
