import { randomInt } from 'node:crypto';
import { SYLLABUS_BANK } from './syllabus-bank.js';
import { GameError } from './game-logic.js';
import { parseAuthoredQuestions } from './syllabus-import.js';
import { assessDraft, MOBILE_OPTION_LIMIT } from './syllabus-draft.js';

export const SYLLABUS_TEXT_LIMIT=120000;
const normalize=value=>String(value).normalize('NFC').toLocaleLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
const compact=value=>String(value).replace(/[\u00ad\u200b]/g,'').replace(/\s+/g,' ').trim();
const stop=new Set('тема темы тақырып тақырыбы лекция дәріс topic lecture неделя апта модуль module учебный дисциплина пән сабақ занятие семинар часы часов теория практика изучение основные общий жалпы введение курс раздел изучать содержание это является дегеніміз представляет собой үшін және туралы бойынша'.split(' '));
function tokens(text){return [...new Set((normalize(text).match(/[\p{L}]{3,}/gu)||[]).filter(w=>!stop.has(w)).map(w=>w.slice(0,6)))];}
function overlapTokens(a,b){let score=0;for(const word of a)if(b.has(word))score++;return score;}
const meaningKey=value=>normalize(value).replace(/[\p{P}\p{S}]/gu,'');
const similarKeys=(a,b)=>a===b||Math.min(a.length,b.length)>12&&(a.includes(b)||b.includes(a));
const admin=/^(?:силлабус|пререквизит|постреквизит|контакт|оценивание|оценка|баллы|кредиты|литература|әдебиеттер|пәннің мақсаты|оқытушы|преподаватель|расписание|дедлайн|политика курса|learning outcomes|assessment|references|bibliography|syllabus)(?:\s|[:.—–-]|$)/iu;
const adminTerm=/^(?:тема|темы|лекция|лекции|тақырып|дәріс|неделя|апта|термин|определение|term|definition|мақсаты|сағат|силлабус|пререквизит|постреквизит|контакт|оценивание|оценка|баллы|балл|кредиты|кредит|преподаватель|оқытушы|литература|әдебиеттер|цель курса|задачи курса|всего часов|форма контроля)(?:\s|$)/iu;
const kkPattern=/[әғқңөұүһі]|дегеніміз|деп аталады|жылы/iu;
const langOf=text=>kkPattern.test(text)?'kk':/\p{Script=Cyrillic}/u.test(text)?'ru':'en';
const labels={ru:{definition:'Определение',purpose:'Назначение',cause:'Причина',year:'Дата',list:'Перечень',document:'Загруженный документ',basic:'Базовая',medium:'Средняя',review:'Проверьте черновик по приведённому фрагменту.',difficulty:'Оценка сложности по структуре вопроса, не по результатам студентов.'},kk:{definition:'Анықтама',purpose:'Қолданылуы',cause:'Себеп',year:'Мерзім',list:'Тізім',document:'Жүктелген құжат',basic:'Бастапқы',medium:'Орташа',review:'Жоба нұсқасын берілген үзіндімен салыстырып тексеріңіз.',difficulty:'Күрделілік студенттердің нәтижесімен емес, сұрақ құрылымымен бағаланды.'},en:{definition:'Definition',purpose:'Purpose',cause:'Cause',year:'Date',list:'List',document:'Uploaded document',basic:'Basic',medium:'Intermediate',review:'Check the draft against the quoted passage.',difficulty:'Difficulty is a structural estimate, not a calibrated student measure.'}};
const statementLabel={ru:'Утверждение',kk:'Тұжырым',en:'Statement'};
const factKinds=['definition','purpose','cause','year','list','statement'];
// Only use predicates that connect a named concept to an explicit claim.
const statementPattern=/^(.{2,100}?)\s+((?:показывает|отражает|измеряет|определяет|описывает|помогает|позволяет|характеризует|рассчитывается|вычисляется|измеряется|зависит от|равен|равна|равно|shows|reflects|measures|determines|describes|helps|allows|is calculated|is measured|depends on|equals)\s+.{8,450})$/iu;
const kkStatementPattern=/^(.{2,100}?)\s+((?:(?:[\p{L}\p{N}-]+\s+){0,4}[\p{L}]+(?:ны|ні|ды|ді|ты|ті|сын|сін|ға|ге))\s+.{0,360}?(?:көрсетеді|өлшейді|сипаттайды|анықтайды|бейнелейді|есептеледі|тәуелді|мүмкіндік береді)[.!]?)$/iu;
const statementSubject=/^(?:когда|если|для|на|в|за|по|при|это|этот|эта|такие|они|он|она|оно|котор[а-я]+|как|when|if|for|in|the following|it|they|бұл|осы|ол|егер|мысалы)\s|^(?:он|она|оно|они|это|it|they|ол|бұл)$/iu;

export function checkedText(text){
 if(typeof text!=='string'||text.trim().length<30||text.length>SYLLABUS_TEXT_LIMIT)throw new GameError(`Нужен текст документа от 30 до ${SYLLABUS_TEXT_LIMIT} символов.`);
 return text.normalize('NFC').replace(/\u0000/g,'').replace(/\r/g,'').replace(/[\u00ad\u200b]/g,'');
}
function heading(raw){
 const line=raw.trim();
 const explicit=line.match(/^(?:(?:тема|тақырып|topic)(?!\p{L})(?:\s*[№#]?\s*\d+)?|(?:лекция|дәріс|lecture|глава|chapter|раздел)\s*[№#]?\s*\d+)\s*[.:)–—-]*\s*(.{3,190})$/iu);
 if(explicit)return compact(explicit[1]);
 if(/^#{1,4}\s+\S/.test(line))return compact(line.replace(/^#{1,4}\s+/,''));
 if(/^\d{1,2}[.)]\s+.{5,170}$/u.test(line)&&!/[—–=:]/u.test(line)&&!/[.!?]$/.test(line))return compact(line.replace(/^\d+[.)]\s*/,''));
 return null;
}
function unitsFrom(text,diagnostics={}){
 const lines=text.split('\n'),units=[];let section='',blocked=false;
 for(let i=0;i<lines.length&&units.length<3000;i++){
  const raw=lines[i].trim();if(!raw)continue;
  const title=heading(raw);
  if(title){section=title;blocked=admin.test(title);continue;}
  if(admin.test(raw)&&raw.length<150){if(/^(?:литература|әдебиеттер|references|bibliography|оценивание|assessment)[:\s]*$/iu.test(raw)){section=raw;blocked=true;}continue;}
  if(blocked||admin.test(raw)||/https?:\/\/|\bISBN\b|\bdoi:/iu.test(raw))continue;
  // Rejoin PDF-wrapped prose, but never consume a new fact, table or heading.
  let value=raw,end=i;
  while(end+1<lines.length&&value.length<700&&!/[.!?;]$/.test(value)){
   const next=lines[end+1].trim();
   if(!next||heading(next)||admin.test(next)||/[—–:|\t]/.test(next)||!/^\p{Ll}/u.test(next))break;
   value=value.replace(/(?<=\p{L})-$/u,'')+(value.endsWith('-')?'':' ')+next;end++;
  }
  const pieces=value.split(/(?<=[!?])\s+|(?<=\.)\s+(?=[А-ЯA-ZӘҒҚҢӨҰҮҺІ])/u);
  for(const piece of pieces){const excerpt=compact(piece);if(excerpt.length>=12&&excerpt.length<=2000)units.push({excerpt,section,line:i+1,endLine:end+1,sourceId:`prose:${i+1}:${units.length}`,tableCells:piece.includes('\t')?piece.split(/\t+/).map(compact):null});else if(excerpt.length>2000)diagnostics.oversizeUnits=(diagnostics.oversizeUnits||0)+1;}
  i=end;
 }
 return units;
}
function termOK(term){return term.length>=2&&term.length<=100&&term.split(/\s+/).length<=10&&!adminTerm.test(term)&&!/[!?;]|\d{4}/u.test(term);}
const enumeration=/\b(?:includes|consists of)\b|относятся|включает|включают|состоит|следующ|перечисл|түрлері|жатады|кіреді/iu;
function extractFacts(text,diagnostics={},units=unitsFrom(text,diagnostics)){
 const facts=[],seen=new Set(),recognizedSources=new Set();diagnostics.unrecognizedUnits=0;diagnostics.samples=[];
 function add(kind,term,answer,unit,issues=[]){
  term=compact(term).replace(/^[\s\d.)«"“]+|[»"”]+$/gu,'').trim();answer=compact(answer).replace(/[.;]$/u,'').trim();
  if(kind!=='year'&&(!termOK(term)||answer.length<5||answer.length>1800))return;
  recognizedSources.add(unit.sourceId);
  const factKey=kind+'|'+normalize(term)+'|'+normalize(answer);if(seen.has(factKey))return;seen.add(factKey);
  facts.push({...unit,kind,term,answer,definition:answer,language:langOf(unit.excerpt),issues});
 }
 for(const unit of units){
  const line=unit.excerpt;
  let m=line.match(/^Под\s+[«"“]?(.{2,90}?)[»"”]?\s+(?:понимают|понимается)\s+(.{5,1800})$/iu)
   ||line.match(/^(?:Термин|Понятие)\s+[«"“]?(.{2,90}?)[»"”]?\s+(?:означает|обозначает)\s+(.{5,1800})$/iu)
   ||line.match(/^(.{2,100}?)\s+(?:[—–-]\s*(?:(?:это|бұл)\s+)?|(?:это|дегеніміз|представляет собой|называется|is defined as|refers to|is(?!\s+(?:used|designed|calculated|measured)\b))\s+)(.{5,1800})$/iu);
  if(m)add('definition',m[1].replace(/\s+(?:дегеніміз|деген|бұл)$/iu,''),m[2],unit);
  const colon=line.match(/^(.{2,100}?)\s*:\s+(.{5,1800})$/u);
  if(!m&&colon){
   if(enumeration.test(colon[1]))add('list',colon[1],colon[2],unit);
   else if(colon[1].split(/\s+/).length<=5&&!/^(?:к |в |на |при |если |когда |почему |как |задание|пример|например)/iu.test(colon[1]))add('definition',colon[1],colon[2],unit);
  }
  if(!m&&!colon){const cells=unit.tableCells||line.replace(/^\||\|$/g,'').split(/\s*\|\s*/).map(compact);if(cells.length===2&&!/^-+$/.test(cells[1]))add('definition',cells[0],cells[1],unit);}
  const relation=line.match(/^(.{2,100}?)\s+(?:используется для|применяется для|предназначен(?:а|о)? для|служит для|is used for|is designed for)\s+(.{5,1800})$/iu);
  if(relation)add('purpose',relation[1],relation[2],unit);
  const kkPurpose=line.match(/^([\p{L}][\p{L}\p{N}-]{1,60})\s+(.{5,1800}?)\s+үшін\s+(?:қолданылады|пайдаланылады)[.]?$/iu);
  if(kkPurpose)add('purpose',kkPurpose[1],kkPurpose[2],unit);
  const cause=line.match(/^(.{2,100}?)\s+(?:возникает|происходит)\s+(?:из-за|вследствие)\s+(.{5,1800})$/iu);
  if(cause)add('cause',cause[1],cause[2],unit);
  const kkCause=line.match(/^([\p{L}][\p{L}\p{N}-]{1,60})\s+(.{5,1800}?)\s+(?:салдарынан|себебінен)\s+пайда болады[.]?$/iu);
  if(kkCause)add('cause',kkCause[1],kkCause[2],unit);
  const years=[...line.matchAll(/(?<!\d)(1\d{3}|20\d{2})(?!\d)\s*(?:год(?:у|а|ом)?(?!\p{L})|г\.|жылы|жыл(?:ы|ғы)?|year\b)/giu)];
  for(const year of years)add('year',line,year[1],unit,years.length>1?['partial_years']:[]);
  if(!recognizedSources.has(unit.sourceId)){
   const statement=line.match(statementPattern)||line.match(kkStatementPattern);
   if(statement&&!statementSubject.test(statement[1])&&!/[,;:]/u.test(statement[1]))add('statement',statement[1],statement[2],unit);
  }
  if(!recognizedSources.has(unit.sourceId)&&!seen.has('unit|'+normalize(line))){seen.add('unit|'+normalize(line));diagnostics.unrecognizedUnits++;if(diagnostics.samples.length<5)diagnostics.samples.push({line:unit.line,text:line.slice(0,220)});}
  if(facts.length>=180){diagnostics.factLimitReached=true;break;}
 }
 return facts.slice(0,180);
}
export function definitionsFrom(text){return extractFacts(text).filter(f=>f.kind==='definition').map(f=>({...f,definition:f.answer}));}
const IMPORT_TOPIC='Вопросы из документа';
const PROSE_TOPIC={ru:'Учебный материал',kk:'Оқу материалы',en:'Study material'};
function readDocument(text){
 const parsed=parseAuthoredQuestions(text),diagnostics={...parsed.diagnostics},units=unitsFrom(parsed.remainingText,diagnostics);
 const facts=extractFacts(parsed.remainingText,diagnostics,units);
 const documentType=parsed.records.length?(facts.length?'mixed':parsed.records.some(r=>r.sourceFormat==='test')?'test':'qa'):'prose';
 return {...parsed,facts,units,diagnostics,documentType};
}
export function analyzeSyllabus(input){
 const text=checkedText(input),doc=readDocument(text),topics=[],seen=new Set();
 const add=title=>{title=compact(title);if(title.length<3||title.length>190||admin.test(title)||seen.has(normalize(title))||topics.length>=60)return;seen.add(normalize(title));topics.push(title);};
 for(const record of doc.records)add(record.section||IMPORT_TOPIC);
 for(const line of doc.remainingText.split('\n')){const title=heading(line);if(title)add(title);}
 if(!topics.length)for(const fact of doc.facts)add(fact.kind==='year'?(fact.section||'Даты из документа'):fact.term);
 if(!topics.length&&doc.units.some(isStudyPassage))add(PROSE_TOPIC[langOf(doc.units.map(unit=>unit.excerpt).join(' '))]);
 return {topics,characters:text.length,definitions:doc.facts.filter(f=>f.kind==='definition').length,facts:doc.facts.length,authored:doc.records.length,documentType:doc.documentType,diagnostics:doc.diagnostics,
  types:Object.fromEntries(factKinds.map(k=>[k,doc.facts.filter(f=>f.kind===k).length])),
  note:doc.records.length?'Найдены авторские вопросы. Формулировки и явно указанные ответы будут сохранены.':doc.facts.length?'Проверьте найденные темы и факты перед подготовкой вопросов.':'Нет распознанных вопросов или явных учебных фактов. Добавьте конспект или готовые вопросы с ответами; произвольный текст алгоритм пока понимает ограниченно.'};
}
function shuffled(question){const options=question.options.map((text,i)=>({text,correct:i===question.correct}));for(let i=options.length-1;i>0;i--){const j=randomInt(i+1);[options[i],options[j]]=[options[j],options[i]];}return {...question,options:options.map(o=>o.text),correct:options.findIndex(o=>o.correct)};}
function prepare(fact){return {...fact,termKey:meaningKey(fact.term),answerKey:meaningKey(fact.answer),tokenSet:new Set(tokens(fact.term+' '+fact.answer)),sectionKey:normalize(fact.section),sectionTokens:new Set(tokens(fact.section))};}
function selectedTopic(fact,topics){
 const exact=topics.find(topic=>topic.key===(fact.sectionKey||normalize(fact.term)));
 if(exact)return {topic:exact.text,score:12};
 let best=null,score=0;
 for(const topic of topics){const s=overlapTokens(topic.tokenSet,fact.sectionTokens)*3+overlapTokens(topic.tokenSet,fact.tokenSet)+(fact.kind==='year'&&!fact.section&&topic.text==='Даты из документа'?12:0);if(s>score){best=topic.text;score=s;}}
 return best?{topic:best,score}:null;
}
const isStudyPassage=unit=>unit.excerpt.length>=50&&tokens(unit.excerpt).length>=6;
const topicIndexFor=topics=>topics.map(text=>({text,key:normalize(text),tokenSet:new Set(tokens(text))}));

export function collectSyllabusPassages(input,topics,limit){
 const text=checkedText(input),topicIndex=topicIndexFor(topics);
 const units=unitsFrom(parseAuthoredQuestions(text).remainingText).filter(isStudyPassage);
 const groups=new Map(),seen=new Set(),selected=new Map(topicIndex.map(topic=>[topic.key,topic.text]));
 for(const unit of units){
  const topic=unit.section?selected.get(normalize(unit.section))
   :topics.length===1?topics[0]:selectedTopic(prepare({...unit,term:unit.excerpt,answer:unit.excerpt}),topicIndex)?.topic;
  const key=normalize(unit.excerpt);
  if(!topic||seen.has(key))continue;
  seen.add(key);
  const group=groups.get(topic)??[];
  group.push({topic,text:unit.excerpt,line:unit.line});
  groups.set(topic,group);
 }
 const entries=[...groups.values()],passages=[];
 let used=0;
 for(let i=0;entries.some(group=>i<group.length);i++){
  for(const group of entries){
   const passage=group[i];
   if(!passage)continue;
   const size=passage.text.length+passage.topic.length+40;
   if(used+size>limit)continue;
   used+=size;
   passages.push({id:passages.length+1,...passage});
   if(limit-used<100)return passages;
  }
 }
 return passages;
}
function prompt(fact,reverse){
 const {language:l,term,answer,excerpt}=fact;
 if(fact.kind==='year'){const masked=excerpt.replace(new RegExp('(?<!\\d)'+answer+'(?!\\d)','u'),'_____');return l==='kk'?`Құжат бойынша бос орынға қай жыл сәйкес келеді: «${masked}»?`:l==='en'?`Which year completes the statement in the document: “${masked}”?`:`Какой год пропущен в утверждении из документа: «${masked}»?`;}
 if(fact.kind==='statement'){
  const masked=`_____ ${answer}`;
  return l==='kk'?`Құжатқа сәйкес бос орынды толықтырыңыз: «${masked}».`:l==='en'?`Complete the statement according to the document: “${masked}”.`:`Какое понятие дополняет утверждение: «${masked}»?`;
 }
 if(fact.kind==='definition'){
  if(reverse)return l==='kk'?`Құжатта «${answer}» деп қай ұғым анықталған?`:l==='en'?`Which term does the document define as “${answer}”?`:`Какой термин в документе определяется так: «${answer}»?`;
  return l==='kk'?`Құжат бойынша «${term}» ұғымының анықтамасын таңдаңыз.`:l==='en'?`According to the document, what is the definition of “${term}”?`:`Какое определение «${term}» приведено в документе?`;
 }
 if(fact.kind==='list')return l==='kk'?`Құжаттағы «${term}» тізімін таңдаңыз.`:l==='en'?`Which list follows “${term}” in the document?`:`Какой перечень приведён после слов «${term}»?`;
 if(fact.kind==='purpose')return l==='kk'?`Құжат бойынша «${term}» не үшін қолданылады?`:l==='en'?`According to the document, what is “${term}” used for?`:`Для чего, согласно документу, используется «${term}»?`;
 return l==='kk'?`Құжатта «${term}» құбылысының қандай себебі көрсетілген?`:l==='en'?`Which cause does the document give for “${term}”?`:`Какую причину явления «${term}» указывает документ?`;
}
const wordCount=value=>value.split(/\s+/u).length;
const containsChoice=(text,option)=>(' '+text.replace(/[^\p{L}\p{N}]+/gu,' ')+' ').includes(' '+option.replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ');
function choiceDistance(answer,option){
 const length=Math.abs(Math.log(option.length/answer.length));
 const words=Math.abs(Math.log(wordCount(option)/wordCount(answer)));
 return length*0.7+words*0.3;
}
function selectChoices(correct,candidates,keyFor=meaningKey){
 const correctKey=keyFor(correct);
 const ranked=candidates
  .filter(candidate=>candidate.text.length<=MOBILE_OPTION_LIMIT&&!similarKeys(correctKey,candidate.key))
  .map(candidate=>({...candidate,distance:choiceDistance(correct,candidate.text)}))
  .sort((a,b)=>b.score-a.score+(a.distance-b.distance)*7||a.text.localeCompare(b.text));
 const unique=[];
 for(const candidate of ranked){
  if(!unique.some(previous=>similarKeys(previous.key,candidate.key)))unique.push(candidate);
  if(unique.length===3)break;
 }
 return {wrong:unique.map(candidate=>candidate.text),distance:unique.reduce((sum,candidate)=>sum+candidate.distance,0)};
}
function qaCategory(record){
 if(record.sourceFormat!=='qa'||record.options.length!==1||record.correct!==0||record.issues.length)return null;
 const {text,options:[answer]}=record;
 if(/^(?:в каком году|when did|what year)\s|қай жылы|нешінші жылы/iu.test(text)&&/^(?:1\d{3}|20\d{2})(?:\s*(?:г\.?|года?|жылы?|year))?$/iu.test(answer))return 'year';
 if(/^(?:что такое|что означает|what is|what does)\s|(?:дегеніміз не|деген не)\s*\?$/iu.test(text)&&answer.length>=12&&answer.length<=MOBILE_OPTION_LIMIT)return 'definition';
 return null;
}
export function generateSyllabusQuestions(input,topics,count,options={}){
 const text=checkedText(input);
 if(!Array.isArray(topics)||topics.length<1||topics.length>60||!topics.every(t=>typeof t==='string'&&t.trim().length>=2&&t.length<=200))throw new GameError('Выберите от 1 до 60 тем (до 200 символов каждая).');
 if(!Number.isSafeInteger(count)||count<1||count>60)throw new GameError('Количество черновиков: от 1 до 60.');
 if(!options||typeof options!=='object'||Array.isArray(options)||['includeBank','useGemini'].some(key=>options[key]!==undefined&&typeof options[key]!=='boolean'))throw new GameError('Проверьте настройки генерации.');
 const doc=readDocument(text),topicIndex=topicIndexFor(topics);
 // Normalize once per request; candidate comparisons use cached keys and token sets.
 const all=doc.facts.map(prepare).map(f=>({...f,selection:selectedTopic(f,topicIndex)})),facts=all.filter(f=>f.selection),groups=new Map(),aliases=new Map();
 for(const fact of all){const alias=aliases.get(fact.answerKey)||new Set();alias.add(fact.termKey);aliases.set(fact.answerKey,alias);}
 for(const fact of all){const k=fact.kind+'|'+fact.language;const bucket=groups.get(k)||[];bucket.push(fact);groups.set(k,bucket);}
 const pool=[],seen=new Set(),generatedBySource=new Map(),diagnostics={...doc.diagnostics,duplicateQuestions:0,suppressedSameSource:0,sparseDrafts:0,outsideTopics:all.length-facts.length};
 const add=(question,priority)=>{
  const k=normalize(question.text);if(seen.has(k)){diagnostics.duplicateQuestions++;return;}seen.add(k);
  while(question.options.length<4)question.options.push('');
  const state=assessDraft(question);pool.push({...question,...state,priority});
 };
 const qaGroups=new Map();
 for(const record of doc.records){
  const category=qaCategory(record);
  if(!category)continue;
  const key=[record.section,langOf(record.text),category].join('|');
  const group=qaGroups.get(key)||[];
  group.push(record);
  qaGroups.set(key,group);
 }
 for(const record of doc.records){
  const topic=record.section||IMPORT_TOPIC;
  if(!topicIndex.some(t=>t.key===normalize(topic))){diagnostics.outsideTopics++;continue;}
  const {text,options,correct,issues,sourceExcerpt,sourceLine,sourceId,sourceFormat,providedAnswer,answerKey}=record;
  const language=langOf(text),category=qaCategory(record);
  const question={text,options:[...options],correct,issues,sourceExcerpt,sourceLine,sourceId,sourceFormat,providedAnswer,answerKey,
   points:25,topic,type:'authored',language,sourceKind:'document',source:`Загруженный документ · авторский вопрос · ${sourceLine}`,
   requiresReview:issues.some(i=>i!=='missing_key'),explanation:'Авторский вопрос: проверьте формулировку и указанный ответ.'};
  if(category){
   const keyFor=category==='year'?value=>value.slice(0,4):meaningKey;
   const candidates=(qaGroups.get([record.section,language,category].join('|'))||[])
    .filter(other=>other!==record&&!similarKeys(meaningKey(text),meaningKey(other.text))&&!containsChoice(normalize(text),normalize(other.options[0])))
    .map(other=>({text:other.options[0],key:keyFor(other.options[0]),score:overlapTokens(tokens(text),new Set(tokens(other.text)))}));
   const {wrong}=selectChoices(options[0],candidates,keyFor);
   if(wrong.length===3){
    question.options.push(...wrong);
    question.explanation=labels[language].review;
    add(shuffled(question),1000);
    continue;
   }
  }
  add(question,1000);
 }
 for(const [index,fact]of facts.entries()){
  const bucket=groups.get(fact.kind+'|'+fact.language)||[],c=labels[fact.language];
  const hasAlias=(aliases.get(fact.answerKey)?.size||0)>1||bucket.some(f=>f!==fact&&!similarKeys(f.termKey,fact.termKey)&&similarKeys(f.answerKey,fact.answerKey));
  const repeatsTerm=containsChoice(normalize(fact.answer),normalize(fact.term));
  const reverseAllowed=fact.kind==='definition'&&fact.answer.length<=150&&!repeatsTerm&&!hasAlias;
  const variants=fact.kind==='statement'?[true]:reverseAllowed?[index%2===0,index%2!==0]:[false];
  let picked=null;
  for(const reverse of variants){
   const correct=reverse?fact.term:fact.answer;
   const sourcePool=fact.kind==='statement'||reverse
    ?all.filter(f=>f.language===fact.language&&(f.kind===fact.kind||(f.kind==='definition'||f.kind==='statement')&&f.selection?.topic===fact.selection.topic))
    :bucket;
   const candidates=sourcePool.filter(f=>f.sourceId!==fact.sourceId&&!similarKeys(f.answerKey,fact.answerKey)&&!similarKeys(f.termKey,fact.termKey))
    .filter(f=>f.selection||overlapTokens(fact.tokenSet,f.tokenSet)>=2)
    .filter(f=>!reverse||!containsChoice(normalize(fact.answer),normalize(f.term)))
    .map(f=>({text:reverse?f.term:f.answer,key:reverse?f.termKey:f.answerKey,
     score:(f.selection?.topic===fact.selection.topic?3:0)+(f.kind===fact.kind?2:0)+Math.min(5,overlapTokens(fact.tokenSet,f.tokenSet))}));
   const candidate={reverse,correct,...selectChoices(correct,candidates)};
   if(!picked||candidate.wrong.length>picked.wrong.length||candidate.wrong.length===picked.wrong.length&&candidate.distance+0.5<picked.distance)picked=candidate;
  }
  if(fact.kind==='statement'&&(repeatsTerm||hasAlias))continue;
  const difficulty=fact.kind==='year'||fact.kind==='definition'&&picked.reverse?'basic':'medium',issues=[...fact.issues];
  if(picked.wrong.length<3)issues.push('sparse_options');
  let question={text:prompt(fact,picked.reverse),options:[picked.correct,...picked.wrong],correct:0,points:25,topic:fact.selection.topic,type:fact.kind,difficulty,difficultyLabel:c[difficulty],language:fact.language,
   sourceKind:'document',sourceId:fact.sourceId,source:`${c.document} · ${c[fact.kind]??statementLabel[fact.language]} · ${fact.line}${fact.endLine>fact.line?'–'+fact.endLine:''}`,sourceExcerpt:fact.excerpt,sourceLine:fact.line,
   issues,requiresReview:issues.includes('partial_years'),explanation:`${c.review} ${c.difficulty}`};
  // Only generated choices are shuffled. Original test options keep their order.
  if(question.options.length===4)question=shuffled(question);
  const ready=assessDraft(question).ready;
  const previous=generatedBySource.get(fact.sourceId);
  if(previous)diagnostics.suppressedSameSource++;
  if(!previous||!previous.ready&&ready)generatedBySource.set(fact.sourceId,{question,ready,priority:100+fact.selection.score});
 }
 for(const {question,priority} of generatedBySource.values()){
  if(question.issues.includes('sparse_options'))diagnostics.sparseDrafts++;
  add(question,priority);
 }
 if(options.includeBank===true)for(const item of SYLLABUS_BANK){
  const tokenSet=new Set(tokens(item.topic+' '+item.tags)),ranked=topicIndex.map(topic=>({topic:topic.text,score:overlapTokens(topic.tokenSet,tokenSet),exact:topic.key===normalize(item.topic)})).sort((a,b)=>b.score-a.score);
  if(ranked[0].exact||ranked[0].score>=2)add(shuffled({...item,options:[...item.options],topic:ranked[0].topic,sourceKind:'bank',language:'ru',difficulty:'basic',difficultyLabel:labels.ru.basic,type:'bank'}),ranked[0].score);
 }
 pool.sort((a,b)=>b.priority-a.priority);const available=pool.length,chosen=[],used=new Map();
 while(pool.length&&chosen.length<count){
  const readyPool=pool.filter(q=>q.ready);
  const candidates=readyPool.length?readyPool:pool;
  const authored=candidates.some(q=>q.type==='authored'),documentPool=candidates.some(q=>q.sourceKind==='document');
  const eligible=candidates.filter(q=>authored?q.type==='authored':!documentPool||q.sourceKind==='document');
  const min=Math.min(...eligible.map(q=>used.get(q.topic)||0)),next=eligible.find(q=>(used.get(q.topic)||0)===min),i=pool.indexOf(next);
  const [{priority,...question}]=pool.splice(i,1);chosen.push(question);used.set(question.topic,(used.get(question.topic)||0)+1);
 }
 const questions=chosen.filter(q=>q.ready),fromDocument=questions.filter(q=>q.sourceKind==='document').length;
 const incompleteCount=chosen.length-questions.length;
 return {questions,drafts:chosen,requested:count,available,remaining:available-chosen.length,fromDocument,fromBank:questions.length-fromDocument,draftCount:chosen.length,incompleteCount,
  diagnostics,skipped:diagnostics.outsideTopics+diagnostics.suppressedSameSource,algorithmVersion:5,documentType:doc.documentType,
  note:chosen.length?`Готовы к добавлению: ${questions.length} из ${count}. Требуют дополнения или проверки: ${incompleteCount}. Проверьте ответы по источнику.`:'По выбранным темам нет подходящих распознанных фактов или готовых вопросов. Добавьте учебный текст или вопросы с ответами. Учебный банк подключается отдельно.'};
}
