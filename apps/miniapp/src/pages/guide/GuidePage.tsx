import { Link, useSearchParams } from 'react-router-dom';
import { Page } from '../../components/layout/Page';
import { SupportButton } from '../../components/SupportButton';
import { Icon } from '../../components/ui/Icon';
import { RichText } from '../../components/ui/RichText';
import { SettingsPath } from '../../components/ui/SettingsPath';
import { StepImage } from '../../components/ui/StepImage';
import { CARD_GUIDE, ACTIVATION_STEPS, CRITICAL_SAFETY_RULE, FAQ, SAFETY_RULES, type GuideStep } from '../../content/guide';
import { StepCard } from '../order/StepCard';

function GuideStepCard({ step, index, isLast }: { step: GuideStep; index: number; isLast: boolean }) {
  return (
    <StepCard index={index + 1} title={step.title} state="active" isLast={isLast}>
      <p className="flex items-start gap-1.5 text-body-md font-semibold leading-relaxed text-on-surface">
        <Icon name="touch_app" className="mt-0.5 text-[18px] text-primary" />
        <span>
          <RichText text={step.action} />
        </span>
      </p>
      {step.path && <SettingsPath path={step.path} />}
      {step.substeps && (
        <ol aria-label={`${step.title}: по нажатиям`} className="flex flex-col gap-1.5">
          {step.substeps.map((substep, substepIndex) => (
            <li key={substep} className="flex items-start gap-space-xs text-body-sm text-on-surface">
              <span
                aria-hidden="true"
                className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-label-sm font-semibold text-primary"
              >
                {substepIndex + 1}
              </span>
              <span>
                <RichText text={substep} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {step.text && (
        <p className="text-body-sm text-on-surface-variant">
          <RichText text={step.text} />
        </p>
      )}
      {step.image && <StepImage image={step.image} />}
      {step.note && (
        <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-space-sm text-body-sm text-warning">
          <Icon name="warning" className="mt-0.5 text-[16px]" />
          <span>
            <RichText text={step.note} />
          </span>
        </p>
      )}
    </StepCard>
  );
}

function SafetyRule({ rule }: { rule: string }) {
  if (rule === CRITICAL_SAFETY_RULE) {
    return (
      <li className="flex items-start gap-space-xs rounded-lg bg-error-container/40 p-space-sm text-body-sm text-error">
        <Icon name="block" className="mt-px text-[18px]" />
        <strong className="font-semibold">{rule}</strong>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-space-xs text-body-sm text-on-surface">
      <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
      <span>
        <RichText text={rule} />
      </span>
    </li>
  );
}

function SafetyRules() {
  return (
    <section aria-labelledby="rules-heading" className="flex flex-col gap-space-sm rounded-xl bg-warning/10 p-space-lg">
      <h2 id="rules-heading" className="flex items-center gap-space-xs text-headline-sm text-warning">
        <Icon name="warning" className="text-[20px]" />
        Важно до начала
      </h2>
      <ul className="flex flex-col gap-space-sm">
        {SAFETY_RULES.map((rule) => (
          <SafetyRule key={rule} rule={rule} />
        ))}
      </ul>
    </section>
  );
}

export function GuidePage() {
  const [params] = useSearchParams();
  const cards = params.get('topic') === 'cards';
  const topics = (
    <nav aria-label="Темы инструкций" className="grid grid-cols-2 gap-2">
      {['Приложения', 'Подарочные карты'].map((topic, index) => {
        const selected = cards === (index === 1);
        return (
          <Link key={topic} to={index ? '/guide?topic=cards' : '/guide'} replace
            aria-current={selected ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-xl px-2 text-center text-label-lg ${
              selected ? 'bg-primary-container text-on-primary' : 'bg-surface-container'
            }`}>
            {topic}
          </Link>
        );
      })}
    </nav>
  );
  if (cards) {
    return (
      <Page subtitle="Инструкции" hasBackButton>
        <div className="flex flex-col gap-4">
          {topics}
          <h1 className="text-headline-lg">Подарочные карты</h1>
          {CARD_GUIDE.map(({ title, text }) => (
            <section key={title} className="rounded-2xl bg-surface-container p-4">
              <h2 className="mb-2 text-headline-sm">{title}</h2>
              <p className="text-on-surface-variant">{text}</p>
            </section>
          ))}
          <SupportButton />
        </div>
      </Page>
    );
  }
  return (
    <Page subtitle="Инструкции">
      <div className="flex flex-col gap-space-lg">
        {topics}
        <section className="rounded-xl bg-surface-container-high p-space-lg">
          <h1 className="text-balance text-headline-lg tracking-tight text-on-surface">Как активировать приложение</h1>
          <p className="mt-space-md flex items-start gap-space-sm rounded-lg bg-primary/10 p-space-sm text-body-sm text-on-surface ring-1 ring-primary/40">
            <Icon name="hourglass_top" className="mt-px text-[18px] text-primary" />
            <span>
              <strong className="font-semibold">Скачать мало.</strong> Приложение откроется только после всех{' '}
              {ACTIVATION_STEPS.length} шагов, около 5 минут.
            </span>
          </p>
        </section>

        <SafetyRules />

        <ol aria-label="Шаги активации" className="flex flex-col gap-space-md">
          {ACTIVATION_STEPS.map((step, index) => (
            <GuideStepCard key={step.title} step={step} index={index} isLast={index === ACTIVATION_STEPS.length - 1} />
          ))}
        </ol>

        <section aria-labelledby="faq-heading" className="flex flex-col gap-space-sm">
          <h2 id="faq-heading" className="px-space-xs text-headline-sm text-on-surface">
            Частые вопросы
          </h2>
          {FAQ.map((item) => (
            <details key={item.question} className="group rounded-xl bg-surface-container p-4">
              <summary className="flex cursor-pointer list-none items-center justify-between text-label-lg text-on-surface [&::-webkit-details-marker]:hidden">
                {item.question}
                <Icon name="expand_more" className="text-[20px] text-on-surface-variant transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-2 text-body-sm text-on-surface-variant">
                <RichText text={item.answer} />
              </p>
            </details>
          ))}
        </section>

        <SupportButton />
      </div>
    </Page>
  );
}
