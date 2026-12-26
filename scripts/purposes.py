"""Offline purpose tags. Keep the upstream category, capability types and load mode independent."""
import gzip
import json
import re
from collections import Counter
from pathlib import Path

RULES = {
    '产品':r'产品经理|产品管理|产品策划|产品工作台|产品需求|产品设计|产品路线|产品分析|需求文档|需求分析|需求管理|需求评审|竞品|用户调研|用户研究|用研|用户故事|用户画像|交互原型|原型图|原型设计|产品原型|原型制作|可交互原型|产品规划|产品研发|产品功能|验收标准|\b(?:prd|brd|mrd|product[- ](?:manager|management|design|workbench|spec|planning|roadmap)|wireframes?|user stories|ux research)\b',
    '设计':r'平面设计|界面设计|创意设计|设计工作台|设计稿|设计图|设计系统|设计规范|设计师|设计工具|设计素材|设计风格|交互设计|原型设计|海报|插画|图标生成|品牌视觉|视觉设计|UI\s*(?:设计|生成|原型)|页面设计|网页设计|网页排版|图文卡片|信息图|矢量图|配色方案|绘图|画布创作|画板|figma|sketch design|\b(?:design|designer|wireframes?|typography|poster|ui[- /]ux|ux[- /]ui|logo|canva|blender|cad)\b',
    '开发':r'代码(?:审|评|质|分析|生成|重构|编写|调试|测试|开发|仓库)|编程|程序员|开发者工具|架构审计|技术债|单元测试|测试用例|前端开发|后端开发|调试器|开发环境|合并请求|\b(?:git|github|gitlab|pull request|code[- ]?review|developer|coding|lint|debugger|typescript|vscode|ide)\b',
    '数据分析':r'数据(?:分析|统计|可视化|清洗|处理|查询|挖掘|看板|报表)|数据集|数据库|统计分析|透视表|电子表格|表格读取|图表生成|\b(?:analytics|sql|sqlite|postgres|mysql|csv|pandas|data analysis|dashboard)\b',
    '办公':r'办公|文档(?:编辑|处理|生成|转换|管理|排版)|表格|幻灯片|演示文稿|周报|日报|会议纪要|邮件|日历|待办|任务管理|\b(?:excel|xlsx|pptx?|word|docx?|pdf|powerpoint|office|wps|slides?|email|calendar|todo)\b',
    '写作':r'写作|文案|小说|剧本|写稿|润色|改写|创作助手|文章生成|去\s*AI\s*味|文风|写书|创作长文|\b(?:writing|writer|copywriting|novel|storytelling)\b',
    '营销运营':r'营销|竞价广告|新媒体|自媒体|电商|带货|小红书|公众号|内容运营|社媒运营|店铺|商品图|短视频运营|\b(?:marketing|seo|ads|ecommerce|shopify|xiaohongshu)\b',
    '科研学习':r'学术|科研|论文|文献|期刊|引用核[查验]|教学|备考|背单词|课程|教育|学习助手|学英语|考试|题库|\b(?:arxiv|zotero|pubmed|citation|scholar|research|study|academic|learning)\b',
    '知识管理':r'知识库|笔记|知识图谱|资料整理|知识管理|稍后读|思维导图|\b(?:notion|obsidian|logseq|rag|notebook|mindmap)\b',
    '图像视频':r'图像生成|生图|图片生成|图片编辑|文生图|图生图|视频(?:生成|制作|创作|编辑|剪辑|转码|分析)|文生视频|图生视频|剪辑|多模态|摄影|渲染器|\b(?:remotion|ffmpeg|comfyui|midjourney|image[- ]gen|video|photoshop)\b',
    '音频语音':r'配音|语音(?:输入|输出|合成|转|识别)|音频|音乐|播客|\b(?:tts|asr|speech|voice|audio|music)\b',
    '运维安全':r'服务器管理|部署|运维|安全审计|日志分析|容器管理|\b(?:docker|kubernetes|ssh|devops|firewall|security)\b',
    '金融财务':r'金融|财务|报销|会计|发票|基金|股市|股票|证券|行情|交易策略|量化交易|加班费|\b(?:finance|stock|invoice|accounting)\b',
    '翻译':r'翻译|双语|译文|\b(?:translator|translate|translation)\b',
    '协作沟通':r'协同办公|团队协作|团队沟通|群聊|飞书|企业微信|钉钉|\b(?:slack|discord|telegram|lark|teams)\b',
    '自动化':r'自动化|定时任务|工作流|批处理|任务编排|\b(?:workflow|automation|automate|cron)\b',
}
FALLBACK = {
 'UI 增强':'界面外观','主题与外观':'界面外观','工具与能力':'通用工具','会话与消息':'聊天辅助',
 '工作流与自动化':'自动化','开发与运行时':'开发','用量与计费':'用量管理','模型与账号接入':'模型接入',
 '记忆':'记忆管理','技能包':'通用工具','娱乐':'休闲娱乐','通知与集成':'协作沟通','安全与权限':'运维安全',
 '远程与移动端':'远程控制','文档与渲染':'办公','浏览器与网页':'网页浏览','视觉与多模态':'图像视频',
 'Git 与代码评审':'开发','语音与音频':'音频语音','身份与通信':'协作沟通','插件市场与管理':'插件管理',
 'AGI 架构探索':'智能体','WSL 与 Windows 互操作':'系统工具'
}
patterns=[(tag,re.compile(rule,re.I))for tag,rule in RULES.items()]

def classify(r):
    text=(r['name'].replace('_',' ')+' '+r['description'])
    tags=[tag for tag,rule in patterns if rule.search(text)]
    return tags[:3] or [FALLBACK.get(r['category'],'通用工具')]

if __name__=='__main__':
    path=Path('data/catalog.json.gz')
    data=json.loads(gzip.decompress(path.read_bytes()))
    for r in data['rows']:
        r['purposes']=classify(r)
    path.write_bytes(gzip.compress(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode(),mtime=0))
    print(Counter(x for r in data['rows'] for x in r['purposes']))
