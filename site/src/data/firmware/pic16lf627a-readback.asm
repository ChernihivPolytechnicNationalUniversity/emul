        #include <p16f627a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x02             ; Preload the RB1 latch while pins are inputs
        movwf   PORTB
        bsf     PORTB,6          ; Reads all pins first. RB1 is pulled low
        banksel TRISB
        movlw   0xBD             ; Now enable the RB1 and RB6 outputs
        movwf   TRISB
        banksel PORTB
idle    sleep
        goto    idle
        end
