import { Container, Section } from "@radix-ui/themes";
import { DlpPanel } from "@/components/DlpPanel";

export default function Page() {
  return (
    <Container size="4">
      <Section size="2">
        <DlpPanel />
      </Section>
    </Container>
  );
}
